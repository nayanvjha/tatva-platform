import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ScreenId,
  type CannotPublishReason,
  type CreatePortfolioProject,
  type PortfolioProjectDetail,
  type PortfolioIdeasTags,
  type InspirationBands,
  type PortfolioProjectList,
  type PortfolioStatus,
  type UpdatePortfolioProject,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import {
  CROP_RENDER_JOB,
  cropRenderJobId,
  cropVersion,
  type CropRect,
  type CropRenderData,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { FeedOrderRefresh } from '../../common/jobs/feed-order-refresh';
import { DB, MEDIA_JOBS } from '../../infra/infra.module';
import { ProfessionalsService } from '../professionals/professionals.service';
import {
  PortfolioViews,
  imageFacts,
  publishFacts,
  type LoadedProject,
  type ProRow,
} from './portfolio-views';
import { evaluatePublish, imageReady } from './rules';
import { refreshSearchText } from './search-text';

const DAY_MS = 86_400_000;

export interface PortfolioCaller {
  userId: string;
}

/** Owner status changes SRS §13.2 lists; anything else is 409 `INVALID_STATE`. */
const OWNER_TRANSITIONS: Readonly<Record<PortfolioStatus, readonly PortfolioStatus[]>> = {
  draft: ['published'],
  published: ['hidden', 'draft'],
  hidden: ['published', 'draft'],
  held_for_review: [],
};

const STATUS_AUDIT = {
  published: 'portfolio.project_publish',
  hidden: 'portfolio.project_hide',
  draft: 'portfolio.project_draft',
} as const;

/** The current year in India time: a project year after it is refused (SRS §13.3 rule 3). */
export function currentIstYear(now = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(now),
  );
}

export const cannotPublish = (reasons: CannotPublishReason[]) =>
  new ApiError('CANNOT_PUBLISH', { reasons });

/**
 * The owner's projects (08 §2.8, SRS §13; P6-PLAN §5 as amended by the addendum). Every write is
 * one transaction with its audit row, server event and completeness recompute. Nothing is copied
 * or published anywhere on a status change (D-RW-03, D-P6-19): visibility is decided at read
 * time. The only after-commit effect is the crop render job (D-P6-20).
 */
@Injectable()
export class PortfolioService {
  private readonly logger = new Logger(PortfolioService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(MEDIA_JOBS) private readonly media: Queue,
    private readonly views: PortfolioViews,
    private readonly professionals: ProfessionalsService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly idempotency: IdempotencyService,
    private readonly feedOrder: FeedOrderRefresh,
  ) {}

  async list(caller: PortfolioCaller): Promise<PortfolioProjectList> {
    const pro = await this.views.professional(caller.userId);
    return { data: await this.views.ownList(pro) };
  }

  async get(caller: PortfolioCaller, id: string): Promise<PortfolioProjectDetail> {
    const pro = await this.views.professional(caller.userId);
    return this.views.detail(pro, id, this.db.db);
  }

  async create(
    caller: PortfolioCaller,
    body: CreatePortfolioProject,
    idempotencyKey: string | undefined,
    screenHeader: string | undefined,
  ): Promise<{ status: number; body: PortfolioProjectDetail; replayed: boolean }> {
    const screen = ScreenId.safeParse(screenHeader?.trim());
    return this.db.db.transaction(async (tx) => {
      const pro = await this.views.professional(caller.userId, tx);
      return this.idempotency.run(
        tx,
        {
          userId: caller.userId,
          scope: 'POST /professionals/me/portfolio-projects',
          key: idempotencyKey,
          body,
        },
        async () => {
          const owner = await this.views.ownerContext(pro, tx);
          const categoryId = body.category_id ?? pro.primaryCategoryId;
          await this.checkCategory(categoryId, owner.heldCategoryIds, tx);
          const serviceIds = await this.checkServices(pro.id, categoryId, body.service_ids, tx);
          if (body.locality_id) await this.checkLocality(body.locality_id, tx);
          if (body.year !== undefined) checkYear(body.year);
          const [next] = await tx
            .select({ n: sql<number>`coalesce(max(${schema.portfolioProjects.sortOrder}), 0) + 1` })
            .from(schema.portfolioProjects)
            .where(eq(schema.portfolioProjects.professionalId, pro.id));
          const [row] = await tx
            .insert(schema.portfolioProjects)
            .values({
              professionalId: pro.id,
              title: body.title,
              categoryId,
              serviceIds,
              roomType: body.room_type ?? null,
              localityId: body.locality_id ?? null,
              year: body.year ?? null,
              description: body.description ?? null,
              aiEdited: body.ai_edited ?? false,
              rightsConfirmedAt: body.rights_confirmed ? new Date() : null,
              status: 'draft',
              sortOrder: Number(next?.n ?? 1),
            })
            .returning();
          await refreshSearchText(tx, row!.id);
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: caller.userId },
            action: 'portfolio.project_create',
            entityType: 'portfolio_project',
            entityId: row!.id,
            after: { fields: Object.keys(body).sort() },
          });
          await this.events.write(
            tx,
            { userId: caller.userId, role: 'professional' },
            'portfolio_created',
            {
              professional_id: pro.id,
              project_id: row!.id,
              has_locality: row!.localityId !== null,
              ai_edited: row!.aiEdited,
              source_screen_id: screen.success ? screen.data : null,
            },
          );
          return {
            status: 201,
            resourceType: 'portfolio_project',
            resourceId: row!.id,
            body: await this.views.toDetail({ project: row!, images: [] }, owner, tx),
          };
        },
        (_type, id) => this.views.detail(pro, id, tx),
      );
    });
  }

  /** PATCH rules 1 to 10 (P6-PLAN §5), in that order, in one transaction. */
  async update(
    caller: PortfolioCaller,
    id: string,
    body: UpdatePortfolioProject,
  ): Promise<PortfolioProjectDetail> {
    return this.db.db.transaction(async (tx) => {
      // 1. Lock the project; another owner's, a deleted or an unknown project is 404.
      const pro = await this.views.professional(caller.userId, tx);
      const lp = await this.views.load(pro, id, tx, 'update');
      const p = lp.project;
      const target = body.status;
      const statusChange = target !== undefined && target !== p.status;
      // 2. A held project's status is Tatva's to change.
      if (target !== undefined && p.status === 'held_for_review') {
        throw new ApiError('PROJECT_HELD');
      }
      // 3. Removed by Tatva (D-P6-37).
      if (target !== undefined && p.moderationHiddenAt) {
        if (target === 'published') throw cannotPublish(['MODERATION_HIDDEN']);
        throw new ApiError('INVALID_STATE', { rule: 'removed_by_tatva' });
      }
      if (statusChange) checkTransition(p.status, target);
      // 4. Publishing suspended (REQ-SAFE-010): already published projects stay published.
      if (statusChange && target === 'published' && pro.publishingSuspendedAt) {
        throw new ApiError('PUBLISHING_SUSPENDED');
      }
      // 5. Fields.
      const owner = await this.views.ownerContext(pro, tx);
      const set: Partial<typeof schema.portfolioProjects.$inferInsert> = {};
      const categoryId = body.category_id ?? p.categoryId;
      if (body.category_id !== undefined && body.category_id !== p.categoryId) {
        await this.checkCategory(body.category_id, owner.heldCategoryIds, tx);
        set.categoryId = body.category_id;
        if (body.service_ids === undefined) {
          set.serviceIds = await this.servicesStillIn(p.serviceIds, body.category_id, tx);
        }
      }
      if (body.service_ids !== undefined) {
        set.serviceIds = await this.checkServices(pro.id, categoryId, body.service_ids, tx);
      }
      if (body.title !== undefined) set.title = body.title;
      if (body.description !== undefined) set.description = body.description;
      if (body.room_type !== undefined) set.roomType = body.room_type;
      if (body.ai_edited !== undefined) set.aiEdited = body.ai_edited;
      if (body.locality_id !== undefined) {
        if (body.locality_id !== null) await this.checkLocality(body.locality_id, tx);
        set.localityId = body.locality_id;
      }
      if (body.year !== undefined) {
        if (body.year !== null) checkYear(body.year);
        set.year = body.year;
      }
      if (body.cover_image_id !== undefined) {
        if (body.cover_image_id !== null) {
          const chosen = lp.images.find((li) => li.image.id === body.cover_image_id);
          if (!chosen) throw invalidField('cover_image_id', 'cover_not_in_project');
          if (!imageReady(imageFacts(chosen))) {
            throw invalidField('cover_image_id', 'cover_not_ready');
          }
        }
        set.coverImageId = body.cover_image_id;
      }
      if (body.rights_confirmed === true && !p.rightsConfirmedAt)
        set.rightsConfirmedAt = new Date();
      if (body.rights_confirmed === false) set.rightsConfirmedAt = null;
      // 6. Rights may be withdrawn from a published project only with a move to draft or hidden.
      if (
        body.rights_confirmed === false &&
        p.status === 'published' &&
        target !== 'draft' &&
        target !== 'hidden'
      ) {
        throw cannotPublish(['RIGHTS_NOT_CONFIRMED']);
      }
      // 7. Status, with every unmet publish rule at once.
      const firstPublication = p.publishedAt === null;
      if (statusChange && target === 'published') {
        const after: LoadedProject = { project: { ...p, ...set }, images: lp.images };
        const reasons = evaluatePublish(publishFacts(after));
        if (reasons.length > 0) throw cannotPublish(reasons);
        set.status = 'published';
        if (firstPublication) set.publishedAt = new Date();
        if (owner.reason === null) {
          await tx
            .update(schema.professionals)
            .set({ lastPortfolioPublishedAt: sql`now()` })
            .where(eq(schema.professionals.id, pro.id));
        }
      } else if (statusChange) {
        set.status = target;
      }
      // 7b. Ideas tagging (MB-4): at most two active styles, and the "Show in Ideas" switch.
      if (body.show_in_ideas !== undefined) set.showInIdeas = body.show_in_ideas;
      // 7c. EC-007 inspiration tags: words only; null clears a tag (never guessed elsewhere).
      if (body.home_type_band !== undefined) set.homeTypeBand = body.home_type_band;
      if (body.budget_band !== undefined) set.budgetBand = body.budget_band;
      if (body.room_size_band !== undefined) set.roomSizeBand = body.room_size_band;
      if (body.style_ids !== undefined) await this.replaceStyles(p.id, body.style_ids, tx);
      if (Object.keys(set).length > 0) {
        await tx
          .update(schema.portfolioProjects)
          .set(set)
          .where(eq(schema.portfolioProjects.id, p.id));
      }
      await refreshSearchText(tx, p.id);
      // 8. Audit: field names only (text values are redacted anyway), and the status move.
      const fields = Object.keys(body)
        .filter((k) => k !== 'status')
        .sort();
      if (fields.length > 0) {
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: caller.userId },
          action: 'portfolio.project_update',
          entityType: 'portfolio_project',
          entityId: p.id,
          after: { fields },
        });
      }
      if (statusChange) {
        await this.statusEffects(tx, caller, pro, lp, target, firstPublication);
      }
      // 10. Completeness, then the fresh view.
      await this.professionals.refreshMissing(pro.id, tx);
      return this.views.detail(pro, p.id, tx);
    });
  }

  async remove(caller: PortfolioCaller, id: string): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const pro = await this.views.professional(caller.userId, tx);
      const { project: p } = await this.views.load(pro, id, tx, 'update');
      const wasPublished = p.status === 'published';
      // `portfolio_deleted_ck`: a deleted project is never published.
      await tx
        .update(schema.portfolioProjects)
        .set({ deletedAt: sql`now()`, status: 'draft' })
        .where(eq(schema.portfolioProjects.id, p.id));
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'portfolio.project_delete',
        entityType: 'portfolio_project',
        entityId: p.id,
        before: { status: p.status },
        after: { was_published: wasPublished },
      });
      await this.events.write(
        tx,
        { userId: caller.userId, role: 'professional' },
        'portfolio_deleted',
        { professional_id: pro.id, project_id: p.id, was_published: wasPublished },
      );
      await this.professionals.refreshMissing(pro.id, tx);
    });
  }

  /**
   * Audit and events of an owner status move (PATCH rules 8 and 9; also used by the image
   * remove's `then_status`). `portfolio_published` fires on every move to published, show
   * included (PORTFOLIO-011).
   */
  async statusEffects(
    tx: Tx,
    caller: PortfolioCaller,
    pro: ProRow,
    lp: LoadedProject,
    target: 'draft' | 'published' | 'hidden',
    firstPublication: boolean,
  ): Promise<void> {
    const p = lp.project;
    await this.audit.write(tx, {
      actor: { actorType: 'user', actorId: caller.userId },
      action: STATUS_AUDIT[target],
      entityType: 'portfolio_project',
      entityId: p.id,
      before: { status: p.status },
      after: { status: target },
    });
    const actor = { userId: caller.userId, role: 'professional' as const };
    // J-23 (TC14.3): a publish or unpublish changes the Ideas order keys; one debounced refresh.
    await this.feedOrder.request();
    if (target === 'published') {
      await this.events.write(tx, actor, 'portfolio_published', {
        professional_id: pro.id,
        project_id: p.id,
        image_count: lp.images.length,
        is_first_published: firstPublication,
        days_since_created: Math.max(0, Math.floor((Date.now() - p.createdAt.getTime()) / DAY_MS)),
        rights_confirmed: true,
      });
    } else if (target === 'hidden') {
      await this.events.write(tx, actor, 'portfolio_hidden', {
        professional_id: pro.id,
        project_id: p.id,
        is_moderation: false,
      });
    }
  }

  /**
   * After commit: ask the worker to render (or clear) the private crop derivatives (addendum A3,
   * D-P6-20). A lost enqueue is logged, never turned into an error: the change is saved and the
   * owner's own screens apply the crop at display time.
   */
  async enqueueCropRender(imageId: string, crop: CropRect | null): Promise<void> {
    const version = crop ? cropVersion(crop) : null;
    const data: CropRenderData = { imageId, version };
    try {
      await this.media.add(CROP_RENDER_JOB, data, {
        jobId: cropRenderJobId(imageId, version),
        removeOnComplete: true,
        removeOnFail: true,
      });
    } catch (err) {
      this.logger.error(
        { image_id: imageId, err: err instanceof Error ? err.message : 'unknown' },
        'crop render enqueue failed',
      );
    }
  }

  // Field checks (SRS §13.3 rules 2 and 3, D-P6-15).

  /**
   * Replaces the project's styles (MB-4). Each id must be an active style (422 STYLE_NOT_ACTIVE);
   * more than two distinct ids is 422 STYLE_LIMIT (the contract caps the array, the trigger backs it).
   */
  private async replaceStyles(
    projectId: string,
    styleIds: readonly string[],
    tx: Tx,
  ): Promise<void> {
    const unique = [...new Set(styleIds)];
    if (unique.length > 2) throw new ApiError('STYLE_LIMIT', { max: 2 });
    if (unique.length > 0) {
      const active = await tx
        .select({ id: schema.styles.id })
        .from(schema.styles)
        .where(and(inArray(schema.styles.id, unique), eq(schema.styles.status, 'active')));
      if (active.length !== unique.length) throw new ApiError('STYLE_NOT_ACTIVE');
    }
    await tx
      .delete(schema.portfolioProjectStyles)
      .where(eq(schema.portfolioProjectStyles.projectId, projectId));
    if (unique.length > 0) {
      await tx
        .insert(schema.portfolioProjectStyles)
        .values(unique.map((styleId) => ({ projectId, styleId })));
    }
  }

  /** GET .../{id}/ideas-tags (MB-4, P-14): styles, the Ideas switch and each photo's room. */
  async ideasTags(caller: PortfolioCaller, id: string): Promise<PortfolioIdeasTags> {
    const pro = await this.views.professional(caller.userId, this.db.db);
    const lp = await this.views.load(pro, id, this.db.db);
    const styles = await this.db.db
      .select({ id: schema.portfolioProjectStyles.styleId })
      .from(schema.portfolioProjectStyles)
      .where(eq(schema.portfolioProjectStyles.projectId, lp.project.id));
    const images = await this.db.db
      .select({ id: schema.portfolioImages.id, room: schema.portfolioImages.roomType })
      .from(schema.portfolioImages)
      .where(eq(schema.portfolioImages.projectId, lp.project.id))
      .orderBy(schema.portfolioImages.sortOrder, schema.portfolioImages.id);
    return {
      style_ids: styles.map((s) => s.id).sort(),
      show_in_ideas: lp.project.showInIdeas,
      images: images.map((i) => ({ id: i.id, room_type: i.room })),
    };
  }

  /** GET .../{id}/inspiration-tags (EC-007): the project's three tags, null where untagged. */
  async inspirationTags(caller: PortfolioCaller, id: string): Promise<InspirationBands> {
    const pro = await this.views.professional(caller.userId, this.db.db);
    const lp = await this.views.load(pro, id, this.db.db);
    return {
      home_type: lp.project.homeTypeBand,
      budget: lp.project.budgetBand,
      room_size: lp.project.roomSizeBand,
    };
  }

  private async checkCategory(
    categoryId: string,
    held: ReadonlySet<string>,
    tx: Tx,
  ): Promise<void> {
    if (!held.has(categoryId)) throw new ApiError('CATEGORY_NOT_HELD');
    const [category] = await tx
      .select({ status: schema.categories.status })
      .from(schema.categories)
      .where(eq(schema.categories.id, categoryId));
    if (category?.status !== 'active') {
      throw new ApiError('CATEGORY_INACTIVE', { category_ids: [categoryId] });
    }
  }

  /** Each service is one the professional offers and belongs to the project's category. */
  private async checkServices(
    professionalId: string,
    categoryId: string,
    serviceIds: string[] | undefined,
    tx: Tx,
  ): Promise<string[]> {
    const wanted = [...new Set(serviceIds ?? [])];
    if (wanted.length === 0) return [];
    const offered = await tx
      .select({ s: schema.services })
      .from(schema.professionalServices)
      .innerJoin(schema.services, eq(schema.services.id, schema.professionalServices.serviceId))
      .where(
        and(
          eq(schema.professionalServices.professionalId, professionalId),
          inArray(schema.services.id, wanted),
        ),
      );
    if (offered.length !== wanted.length || offered.some((o) => o.s.categoryId !== categoryId)) {
      throw new ApiError('SERVICE_NOT_IN_CATEGORY');
    }
    if (offered.some((o) => !o.s.active)) {
      throw new ApiError('CATEGORY_INACTIVE', { reason: 'service_inactive' });
    }
    return wanted;
  }

  /** On a category change without new services, keep only those of the new category. */
  private async servicesStillIn(
    serviceIds: string[],
    categoryId: string,
    tx: Tx,
  ): Promise<string[]> {
    if (serviceIds.length === 0) return [];
    const rows = await tx
      .select({ id: schema.services.id })
      .from(schema.services)
      .where(
        and(inArray(schema.services.id, serviceIds), eq(schema.services.categoryId, categoryId)),
      );
    const keep = new Set(rows.map((r) => r.id));
    return serviceIds.filter((sid) => keep.has(sid));
  }

  private async checkLocality(localityId: string, tx: Tx): Promise<void> {
    const [locality] = await tx
      .select({ active: schema.localities.active })
      .from(schema.localities)
      .where(eq(schema.localities.id, localityId));
    if (!locality?.active) throw invalidField('locality_id', 'locality_inactive');
  }
}

export function invalidField(path: string, rule: string): ApiError {
  return new ApiError('VALIDATION_FAILED', { fields: [{ path, rule }] });
}

function checkYear(year: number): void {
  if (year > currentIstYear()) throw invalidField('year', 'year_in_future');
}

/** SRS §13.2: owner moves not listed are refused. */
export function checkTransition(from: PortfolioStatus, to: PortfolioStatus): void {
  if (!OWNER_TRANSITIONS[from].includes(to)) {
    throw new ApiError('INVALID_STATE', { rule: 'transition_not_allowed', from, to });
  }
}
