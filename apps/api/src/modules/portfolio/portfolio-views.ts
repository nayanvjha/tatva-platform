import { Inject, Injectable } from '@nestjs/common';
import type {
  PortfolioImage,
  PortfolioProjectDetail,
  PortfolioProjectOwn,
  PublicReason,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';
import {
  effectiveCover,
  evaluatePublish,
  imageStage,
  ownerPublicReason,
  projectPublicReason,
  STAGES_WITH_OWNER_LINKS,
  type ImageFacts,
} from './rules';

export type Runner = DbHandle['db'] | Tx;
export type ProRow = typeof schema.professionals.$inferSelect;
export type ProjectRow = typeof schema.portfolioProjects.$inferSelect;
export type ImageRow = typeof schema.portfolioImages.$inferSelect;
export type FileRow = typeof schema.files.$inferSelect;

/** One image with its file, as the rules and the views read it. */
export interface LoadedImage {
  image: ImageRow;
  file: FileRow;
}

/** A project with its images in display order (`sort_order`, then id). */
export interface LoadedProject {
  project: ProjectRow;
  images: LoadedImage[];
}

/** The owner facts every view needs once per request. */
export interface OwnerContext {
  reason: PublicReason | null;
  /** Primary and additional category ids the professional holds now. */
  heldCategoryIds: ReadonlySet<string>;
}

/** "First project" for P7's FD-1 check (D-P6-39, MVP-D-082). */
export type FirstProjectState = 'none' | 'draft' | 'published';

export function imageFacts(li: LoadedImage): ImageFacts {
  return {
    moderationHiddenAt: li.image.moderationHiddenAt,
    file: {
      scanStatus: li.file.scanStatus,
      moderationStatus: li.file.moderationStatus,
      exifStripped: li.file.exifStripped,
      deletedAt: li.file.deletedAt,
    },
  };
}

const byDisplayOrder = (a: LoadedImage, b: LoadedImage) =>
  a.image.sortOrder - b.image.sortOrder ||
  (a.image.id < b.image.id ? -1 : a.image.id > b.image.id ? 1 : 0);

/** Facts for `evaluatePublish` and the cover rule, from a loaded project. */
export function publishFacts(lp: LoadedProject) {
  return {
    title: lp.project.title,
    rightsConfirmed: lp.project.rightsConfirmedAt !== null,
    moderationHidden: lp.project.moderationHiddenAt !== null,
    images: lp.images.map(imageFacts),
  };
}

/** The effective cover of a loaded project (rules.ts `effectiveCover`). */
export function coverOf(lp: LoadedProject): string | null {
  return effectiveCover(
    lp.project.coverImageId,
    lp.images.map((li) => ({ ...imageFacts(li), id: li.image.id, sortOrder: li.image.sortOrder })),
  );
}

/**
 * Read model of the owner's portfolio (08 §2.8): the list cards, the project detail, one image,
 * and the two `ProfessionalSelf` lists. Every rule comes from `rules.ts`; this file only loads
 * rows and signs owner links (5 minutes, D-P6-04 as amended by D-P6-32). Lives beside the
 * portfolio module but is provided by `ProfessionalsModule`, so `GET /professionals/me` can use it
 * without a module cycle.
 */
@Injectable()
export class PortfolioViews {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  /** The professional row of a member, or 404 (`not_started`) when there is none. */
  async professional(userId: string, runner: Runner = this.db.db): Promise<ProRow> {
    const [row] = await runner
      .select()
      .from(schema.professionals)
      .where(and(eq(schema.professionals.userId, userId), isNull(schema.professionals.deletedAt)));
    if (!row) throw new ApiError('NOT_FOUND', { reason: 'not_started' });
    return row;
  }

  async ownerContext(pro: ProRow, runner: Runner = this.db.db): Promise<OwnerContext> {
    const [user] = await runner
      .select({ status: schema.users.status })
      .from(schema.users)
      .where(eq(schema.users.id, pro.userId));
    const additional = await runner
      .select({ id: schema.professionalCategories.categoryId })
      .from(schema.professionalCategories)
      .where(eq(schema.professionalCategories.professionalId, pro.id));
    const heldIds = [pro.primaryCategoryId, ...additional.map((a) => a.id)];
    const active = await runner
      .select({ id: schema.categories.id })
      .from(schema.categories)
      .where(and(inArray(schema.categories.id, heldIds), eq(schema.categories.status, 'active')));
    return {
      reason: ownerPublicReason({
        userStatus: user?.status ?? 'active',
        verificationStatus: pro.verificationStatus,
        hasActiveCategory: active.length > 0,
      }),
      heldCategoryIds: new Set(heldIds),
    };
  }

  /** Images of the given projects with their files, grouped and in display order. */
  async imagesOf(projectIds: string[], runner: Runner): Promise<Map<string, LoadedImage[]>> {
    const out = new Map<string, LoadedImage[]>(projectIds.map((id) => [id, []]));
    if (projectIds.length === 0) return out;
    const rows = await runner
      .select({ image: schema.portfolioImages, file: schema.files })
      .from(schema.portfolioImages)
      .innerJoin(schema.files, eq(schema.files.id, schema.portfolioImages.fileId))
      .where(inArray(schema.portfolioImages.projectId, projectIds));
    for (const row of rows) out.get(row.image.projectId)?.push(row);
    for (const list of out.values()) list.sort(byDisplayOrder);
    return out;
  }

  /** One non-deleted project of this professional with its images, or 404. */
  async load(
    pro: ProRow,
    projectId: string,
    runner: Runner,
    lock: 'update' | null = null,
  ): Promise<LoadedProject> {
    const query = runner
      .select()
      .from(schema.portfolioProjects)
      .where(
        and(
          eq(schema.portfolioProjects.id, projectId),
          eq(schema.portfolioProjects.professionalId, pro.id),
          isNull(schema.portfolioProjects.deletedAt),
        ),
      );
    const [project] = lock ? await query.for(lock) : await query;
    if (!project) throw new ApiError('NOT_FOUND');
    const images = (await this.imagesOf([project.id], runner)).get(project.id) ?? [];
    return { project, images };
  }

  /** Every non-deleted project, newest first (`sort_order DESC, id DESC`, D-P6-02). */
  async loadAll(professionalId: string, runner: Runner): Promise<LoadedProject[]> {
    const projects = await runner
      .select()
      .from(schema.portfolioProjects)
      .where(
        and(
          eq(schema.portfolioProjects.professionalId, professionalId),
          isNull(schema.portfolioProjects.deletedAt),
        ),
      )
      .orderBy(desc(schema.portfolioProjects.sortOrder), desc(schema.portfolioProjects.id));
    const images = await this.imagesOf(
      projects.map((p) => p.id),
      runner,
    );
    return projects.map((project) => ({ project, images: images.get(project.id) ?? [] }));
  }

  /** Cards for P-13 and `own_projects`. */
  async ownList(pro: ProRow, runner: Runner = this.db.db): Promise<PortfolioProjectOwn[]> {
    const owner = await this.ownerContext(pro, runner);
    const all = await this.loadAll(pro.id, runner);
    return Promise.all(all.map((lp) => this.toOwn(lp, owner, runner)));
  }

  async detail(pro: ProRow, projectId: string, runner: Runner): Promise<PortfolioProjectDetail> {
    const lp = await this.load(pro, projectId, runner);
    return this.toDetail(lp, await this.ownerContext(pro, runner), runner);
  }

  /** One image of a loaded project, as the owner sees it. */
  async imageView(lp: LoadedProject, imageId: string): Promise<PortfolioImage> {
    const li = lp.images.find((i) => i.image.id === imageId);
    if (!li) throw new ApiError('NOT_FOUND');
    return this.toImage(li, lp, coverOf(lp));
  }

  async firstProjectState(professionalId: string, runner: Runner = this.db.db) {
    const [row] = await runner
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) FILTER (WHERE ${schema.portfolioProjects.status} = 'published')::int`,
      })
      .from(schema.portfolioProjects)
      .where(
        and(
          eq(schema.portfolioProjects.professionalId, professionalId),
          isNull(schema.portfolioProjects.deletedAt),
        ),
      );
    const state: FirstProjectState =
      (row?.published ?? 0) > 0 ? 'published' : (row?.total ?? 0) > 0 ? 'draft' : 'none';
    return state;
  }

  async toOwn(
    lp: LoadedProject,
    owner: OwnerContext,
    runner: Runner = this.db.db,
  ): Promise<PortfolioProjectOwn> {
    const p = lp.project;
    const stages = lp.images.map((li) => imageStage(imageFacts(li)));
    const reason = projectPublicReason(p, owner.reason);
    const coverId = coverOf(lp);
    const cover = coverId ? lp.images.find((li) => li.image.id === coverId) : undefined;
    const locality = p.localityId ? await this.locality(p.localityId, runner) : null;
    return {
      id: p.id,
      title: p.title,
      status: p.status,
      moderation_hidden: p.moderationHiddenAt !== null,
      public: reason === null,
      public_reason: reason,
      cover_image_url: cover ? await this.sign(cover.file.variants.thumb) : null,
      room_type: p.roomType,
      locality,
      year: p.year,
      image_count: lp.images.length,
      ready_image_count: stages.filter((s) => s === 'ready').length,
      held_image_count: stages.filter((s) => s === 'held').length,
      checking_image_count: stages.filter((s) => s === 'checking' || s === 'waiting_for_review')
        .length,
      ai_edited: p.aiEdited,
      rights_confirmed: p.rightsConfirmedAt !== null,
      sort_order: p.sortOrder,
      first_published_at: p.publishedAt?.toISOString() ?? null,
      published_at: p.publishedAt?.toISOString() ?? null,
      created_at: p.createdAt.toISOString(),
      updated_at: p.updatedAt.toISOString(),
    };
  }

  async toDetail(
    lp: LoadedProject,
    owner: OwnerContext,
    runner: Runner,
  ): Promise<PortfolioProjectDetail> {
    const p = lp.project;
    const [category] = await runner
      .select({ id: schema.categories.id, name: schema.categories.name })
      .from(schema.categories)
      .where(eq(schema.categories.id, p.categoryId));
    const services =
      p.serviceIds.length === 0
        ? []
        : await runner
            .select({ id: schema.services.id, name: schema.services.name })
            .from(schema.services)
            .where(inArray(schema.services.id, p.serviceIds))
            .orderBy(asc(schema.services.sortOrder), asc(schema.services.name));
    const reason = projectPublicReason(p, owner.reason);
    const unmet = evaluatePublish(publishFacts(lp));
    const coverId = coverOf(lp);
    return {
      id: p.id,
      title: p.title,
      description: p.description,
      category: category!,
      category_held: owner.heldCategoryIds.has(p.categoryId),
      services,
      room_type: p.roomType,
      locality: p.localityId ? await this.locality(p.localityId, runner) : null,
      year: p.year,
      ai_edited: p.aiEdited,
      rights_confirmed: p.rightsConfirmedAt !== null,
      status: p.status,
      moderation_hidden: p.moderationHiddenAt !== null,
      public: reason === null,
      public_reason: reason,
      cover_image_id: coverId,
      images: await Promise.all(lp.images.map((li) => this.toImage(li, lp, coverId))),
      publishable: unmet.length === 0,
      unmet_reasons: unmet,
      first_published_at: p.publishedAt?.toISOString() ?? null,
      published_at: p.publishedAt?.toISOString() ?? null,
      created_at: p.createdAt.toISOString(),
      updated_at: p.updatedAt.toISOString(),
    };
  }

  private async toImage(
    li: LoadedImage,
    lp: LoadedProject,
    coverId: string | null,
  ): Promise<PortfolioImage> {
    const stage = imageStage(imageFacts(li));
    const linked = STAGES_WITH_OWNER_LINKS.has(stage);
    const partner =
      li.image.pairKey && li.image.pairRole
        ? lp.images.find((o) => o.image.id !== li.image.id && o.image.pairKey === li.image.pairKey)
        : undefined;
    return {
      id: li.image.id,
      file_id: li.file.id,
      caption: li.image.caption,
      crop: li.image.crop ?? null,
      pair:
        partner && li.image.pairKey && li.image.pairRole
          ? { key: li.image.pairKey, role: li.image.pairRole, with_image_id: partner.image.id }
          : null,
      sort_order: li.image.sortOrder,
      file_state: {
        scan_status: li.file.scanStatus,
        moderation_status: li.file.moderationStatus,
        ready: stage === 'ready',
        stage,
      },
      hidden: li.image.moderationHiddenAt !== null,
      is_cover: coverId === li.image.id,
      thumb_url: linked ? await this.sign(li.file.variants.thumb) : null,
      display_url: linked ? await this.sign(li.file.variants.display) : null,
    };
  }

  private async locality(id: string, runner: Runner = this.db.db) {
    const [row] = await runner
      .select({ id: schema.localities.id, name: schema.localities.name })
      .from(schema.localities)
      .where(eq(schema.localities.id, id));
    return row ?? null;
  }

  private async sign(key: string | undefined): Promise<string | null> {
    if (!key) return null;
    return (await this.storage.signedRead(key, 'image/jpeg')).url;
  }
}
