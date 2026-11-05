import { Inject, Injectable } from '@nestjs/common';
import {
  isReservedSlug,
  PublicSlug,
  type CategoryRef,
  type ConversationSummary,
  type HomeFeed,
  type LocalityRef,
  type PortfolioProjectPublic,
  type ProfessionalProfile,
  type ProfileViewer,
  type PublicCheck,
  type PublicProjectImage,
  type PublicProjectSummary,
  type ServiceRef,
  type VerificationDocType,
} from '@tatva/contracts';
import {
  categoryListedSql,
  imagePublicSql,
  professionalPublicSql,
  projectPublicSql,
  readyImageSql,
  type DbHandle,
} from '@tatva/db';
import { reenquiryAfter, type ConversationStatus } from '@tatva/core';
import type { Storage } from '@tatva/storage';
import { sql as dsql } from 'drizzle-orm';
import type { Sql } from 'postgres';
import type { Actor } from '../../common/access/access.guard';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, STORAGE } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { FIRST_REPLY_MIN_SAMPLE, isoSql, loadCards } from './cards';
import {
  contentTypeOf,
  publicImageVersion,
  servedVariant,
  type PublicVariant,
} from './image-version';
import { publicImage, type PublicFile } from './images';
import { pagePositions } from './query';
import {
  CONVERSATION_JOINS,
  conversationColumns,
  toSummary,
  type ConversationRow,
} from '../conversations/conversation-views';

/** The answer for every unavailable cause: same code, same body (DISCOVERY-013, SEO-009). */
const notFound = () => new ApiError('NOT_FOUND');

/** The largest derivative a public route streams; display is at most about 1.5 MB (NFR-10). */
const PUBLIC_IMAGE_MAX_BYTES = 8_000_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A previous slug: the API answers 301 to the current one (SEO-001, D-P8-18). */
export interface Moved {
  canonicalSlug: string;
}

interface ProfileRow {
  id: string;
  user_id: string;
  slug: string;
  display_name: string;
  business_name: string | null;
  headline: string | null;
  bio: string | null;
  years_experience: number | null;
  team_size: number | null;
  verified_at: string;
  coa_checked_at: string | null;
  first_reply_median_s: number | null;
  is_sample: boolean;
  categories: CategoryRef[] | null;
  services: ServiceRef[] | null;
  localities: LocalityRef[] | null;
  cover: PublicFile | null;
}

interface ProjectRow {
  id: string;
  title: string;
  room_type: PortfolioProjectPublic['room_type'];
  ai_edited: boolean;
  first_published_at: string;
  image_count: number;
  cover: PublicFile | null;
}

/**
 * The public reads of P8 phase 3.3 (08 §2.5, P8-PLAN §5): H-32 and WEB-PROFILE
 * (`GET /professionals/{slug}`), H-34 (`GET /portfolio-projects/{id}`), H-10 (`GET /home`) and
 * the checked image redirect for the web (D-P8-21). Every read applies the verified-only rule
 * (`professionalPublicSql`, `projectPublicSql`, `imagePublicSql`) at read time and returns
 * public fields only (PROFILE-017).
 */
@Injectable()
export class PublicService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(ENV) private readonly env: Env,
    private readonly settings: SettingsService,
  ) {}

  // ---------------------------------------------------------------------------------------------
  // H-32

  async profile(actor: Actor | undefined, slug: string): Promise<ProfessionalProfile | Moved> {
    if (!PublicSlug.safeParse(slug).success || isReservedSlug(slug)) throw notFound();
    const sql = this.db.sql;
    const [row] = await sql<ProfileRow[]>`
      SELECT pr.id, pr.user_id, pr.slug, pr.display_name, pr.business_name, pr.headline, pr.bio,
             pr.years_experience, pr.team_size, pr.is_sample,
             ${sql.unsafe(isoSql('pr.verified_at'))} AS verified_at,
             ${sql.unsafe(isoSql('pr.coa_checked_at'))} AS coa_checked_at,
             CASE WHEN pr.first_reply_sample_size >= ${FIRST_REPLY_MIN_SAMPLE}
                  THEN pr.first_reply_median_s END AS first_reply_median_s,
             (SELECT json_agg(json_build_object('id', c.id, 'slug', c.slug, 'name', c.name)
                              ORDER BY (c.id = pr.primary_category_id) DESC, c.sort_order, c.name)
                FROM categories c
               WHERE c.status = 'active'
                 AND (c.requires_registration IS NULL OR pr.coa_checked_at IS NOT NULL)
                 AND (c.id = pr.primary_category_id
                   OR c.id IN (SELECT category_id FROM professional_categories
                               WHERE professional_id = pr.id))) AS categories,
             (SELECT json_agg(json_build_object('id', sv.id, 'slug', sv.slug, 'name', sv.name)
                              ORDER BY c.sort_order, sv.sort_order, sv.name)
                FROM professional_services ps
                JOIN services sv ON sv.id = ps.service_id AND sv.active
                JOIN categories c ON c.id = sv.category_id AND c.status = 'active'
               WHERE ps.professional_id = pr.id) AS services,
             (SELECT json_agg(json_build_object('id', l.id, 'slug', l.slug, 'name', l.name)
                              ORDER BY l.sort_order, l.name)
                FROM professional_localities pl JOIN localities l ON l.id = pl.locality_id
               WHERE pl.professional_id = pr.id AND l.active) AS localities,
             (SELECT json_build_object('id', cf.id, 'variants', cf.variants, 'variants_meta', cf.variants_meta)
                FROM files cf
               WHERE cf.id = pr.cover_file_id AND cf.scan_status = 'clean' AND cf.exif_stripped
                 AND cf.moderation_status = 'approved' AND cf.deleted_at IS NULL) AS cover
        FROM professionals pr
        JOIN users u ON u.id = pr.user_id
       WHERE pr.slug = ${slug} AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}`;
    if (!row) {
      const [moved] = await sql<{ slug: string }[]>`
        SELECT pr.slug FROM professionals pr JOIN users u ON u.id = pr.user_id
         WHERE ${slug} = ANY(pr.previous_slugs) AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}`;
      if (moved) return { canonicalSlug: moved.slug };
      throw notFound();
    }
    const categories = row.categories ?? [];
    const primary = categories[0];
    if (!primary) throw notFound();

    const projects = await this.projectSummaries(sql, row.id, row.display_name);
    const cover =
      (row.cover
        ? await publicImage(this.storage, row.cover, 'display', `Work by ${row.display_name}`)
        : null) ??
      projects.find((p) => p.cover)?.cover ??
      null;
    return {
      id: row.id,
      slug: row.slug,
      display_name: row.display_name,
      business_name: row.business_name,
      headline: row.headline,
      bio: row.bio,
      primary_category: primary,
      categories,
      services: row.services ?? [],
      localities: row.localities ?? [],
      years_experience: row.years_experience,
      team_size: row.team_size,
      cover,
      verification: await this.verification(sql, row.id, row.verified_at, row.coa_checked_at),
      first_reply_median_s: row.first_reply_median_s,
      projects,
      share_url: this.publicUrl(`/professionals/${row.slug}`),
      viewer: viewerOf(
        actor,
        row.user_id,
        await this.viewerConversation(actor, row.id),
        new Date(),
        {
          blocked: await this.blockedWith(actor, row.user_id),
          reportedAt: await this.reportedAt(actor, 'user', row.user_id),
        },
      ),
      is_sample: row.is_sample,
    };
  }

  /**
   * H-34's viewer (D-P10-14): the same contact rule as the profile, so a block either way turns
   * the project's contact action off too. Null for guests and the public web.
   */
  private async projectViewer(
    actor: Actor | undefined,
    professionalId: string,
    ownerUserId: string,
    projectId: string,
  ): Promise<PortfolioProjectPublic['viewer']> {
    const v = viewerOf(
      actor,
      ownerUserId,
      await this.viewerConversation(actor, professionalId),
      new Date(),
      {
        blocked: await this.blockedWith(actor, ownerUserId),
        reportedAt: await this.reportedAt(actor, 'portfolio_project', projectId),
      },
    );
    return v
      ? {
          is_self: v.is_self,
          can_contact: v.can_contact,
          contact_disabled_reason: v.contact_disabled_reason,
          reported_at: v.reported_at,
        }
      : null;
  }

  /** When the signed-in member reported this target, while the report is open (D-P10-25). */
  private async reportedAt(
    actor: Actor | undefined,
    targetType: 'user' | 'portfolio_project',
    targetId: string,
  ): Promise<string | null> {
    if (actor?.kind !== 'user') return null;
    const [row] = await this.db.sql<{ at: string }[]>`
      SELECT ${this.db.sql.unsafe(isoSql('created_at'))} AS at FROM reports
       WHERE reporter_user_id = ${actor.userId} AND target_type = ${targetType}::report_target
         AND target_id = ${targetId} AND status IN ('open', 'in_review')
       ORDER BY created_at DESC LIMIT 1`;
    return row?.at ?? null;
  }

  /** A block between the signed-in member and the profile's owner, either way (SAFETY-003). */
  private async blockedWith(actor: Actor | undefined, ownerUserId: string): Promise<boolean> {
    if (actor?.kind !== 'user' || actor.userId === ownerUserId) return false;
    const [row] = await this.db.sql<{ blocked: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM blocks WHERE blocker_user_id = ${actor.userId}
                                            AND blocked_user_id = ${ownerUserId})
          OR EXISTS (SELECT 1 FROM blocks WHERE blocker_user_id = ${ownerUserId}
                                            AND blocked_user_id = ${actor.userId}) AS blocked`;
    return row?.blocked === true;
  }

  /**
   * The signed-in homeowner's conversation with this professional, for the contact bar
   * (D-P8-19, P9): its id and status, and when a declined pair may enquire again.
   */
  private async viewerConversation(
    actor: Actor | undefined,
    professionalId: string,
  ): Promise<ViewerConversation | null> {
    if (actor?.kind !== 'user' || actor.activeRole !== 'homeowner') return null;
    const [row] = await this.db.sql<
      { id: string; status: ConversationStatus; declined_at: string | null }[]
    >`SELECT id, status, declined_at FROM conversations
       WHERE homeowner_user_id = ${actor.userId} AND professional_id = ${professionalId}`;
    if (!row) return null;
    const { reenquiry_after_days: days } = await this.settings.get(
      SETTING.messagingLimits.key,
      SETTING.messagingLimits.schema,
    );
    return {
      id: row.id,
      status: row.status,
      reenquiryAfter:
        row.status === 'declined' && row.declined_at
          ? reenquiryAfter(new Date(row.declined_at), days)
          : null,
    };
  }

  /** Published, visible projects in the owner's order (DISCOVERY-012), with their covers. */
  private async projectSummaries(
    sql: Sql,
    professionalId: string,
    name: string,
  ): Promise<PublicProjectSummary[]> {
    const rows = await sql<ProjectRow[]>`
      SELECT pp.id, pp.title, pp.room_type, pp.ai_edited,
             ${sql.unsafe(isoSql('pp.published_at'))} AS first_published_at,
             (SELECT count(*)::int FROM portfolio_images ci JOIN files cf ON cf.id = ci.file_id
               WHERE ci.project_id = pp.id AND ${sql.unsafe(readyImageSql('ci', 'cf'))}) AS image_count,
             (SELECT json_build_object('id', f.id, 'variants', f.variants, 'variants_meta', f.variants_meta)
                FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
               WHERE pi.project_id = pp.id AND ${sql.unsafe(readyImageSql('pi', 'f'))}
               ORDER BY (pi.id = pp.cover_image_id) DESC, pi.sort_order, pi.id
               LIMIT 1) AS cover
        FROM portfolio_projects pp
        JOIN professionals pr ON pr.id = pp.professional_id
        JOIN users u ON u.id = pr.user_id
       WHERE pp.professional_id = ${professionalId}
         AND ${sql.unsafe(projectPublicSql('pp', 'pr', 'u'))}
       ORDER BY pp.sort_order, pp.published_at DESC, pp.id`;
    const out: PublicProjectSummary[] = [];
    for (const r of rows) {
      // A published project whose every photo is held or hidden shows nothing (trust-safety).
      if (r.image_count === 0 || !r.cover) continue;
      out.push({
        id: r.id,
        title: r.title,
        room_type: r.room_type,
        cover: await publicImage(this.storage, r.cover, 'display', `Work by ${name}: ${r.title}`),
        image_count: r.image_count,
        ai_edited: r.ai_edited,
        first_published_at: r.first_published_at,
      });
    }
    return out;
  }

  /**
   * What homeowners may know about the checks (DISCOVERY-014, D-P8-50): accepted document types
   * of verified cases with the day each was accepted, the references confirmed on the latest
   * verified case, and the COA check. Never a file, number, reference name or phone.
   */
  private async verification(
    sql: Sql,
    professionalId: string,
    verifiedAt: string,
    coaCheckedAt: string | null,
  ): Promise<ProfessionalProfile['verification']> {
    const docs = await sql<{ doc_type: VerificationDocType; checked_at: string | null }[]>`
      SELECT d.doc_type, ${sql.unsafe(isoSql('max(d.decided_at)'))} AS checked_at
        FROM verification_documents d
        JOIN verification_cases c ON c.id = d.case_id
       WHERE c.professional_id = ${professionalId} AND c.status = 'verified' AND d.status = 'accepted'
       GROUP BY d.doc_type
       ORDER BY d.doc_type`;
    const [refs] = await sql<{ confirmed: number; checked_at: string | null }[]>`
      SELECT count(*) FILTER (WHERE r.item->>'outcome' = 'confirmed')::int AS confirmed,
             ${sql.unsafe(
               isoSql(`max((r.item->>'contacted_at')::timestamptz)
                         FILTER (WHERE r.item->>'outcome' = 'confirmed')`),
             )} AS checked_at
        FROM (SELECT references_data FROM verification_cases
               WHERE professional_id = ${professionalId} AND status = 'verified'
               ORDER BY decided_at DESC NULLS LAST LIMIT 1) latest,
             jsonb_array_elements(latest.references_data) AS r(item)`;
    const checks: PublicCheck[] = docs.map((d) => ({
      kind: d.doc_type === 'gov_photo_id' ? 'gov_photo_id' : 'business_proof',
      doc_type: d.doc_type,
      count: null,
      checked_at: d.checked_at,
    }));
    const confirmed = refs?.confirmed ?? 0;
    if (confirmed > 0) {
      checks.push({
        kind: 'references',
        doc_type: null,
        count: confirmed,
        checked_at: refs?.checked_at ?? null,
      });
    }
    if (coaCheckedAt) {
      checks.push({ kind: 'coa', doc_type: null, count: null, checked_at: coaCheckedAt });
    }
    return {
      verified_at: verifiedAt,
      checked_doc_types: docs.map((d) => d.doc_type),
      coa_checked_at: coaCheckedAt,
      references_confirmed: confirmed,
      checks,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // H-34

  async project(id: string, actor?: Actor): Promise<PortfolioProjectPublic> {
    if (!UUID.test(id)) throw notFound();
    const sql = this.db.sql;
    const [p] = await sql<
      {
        id: string;
        title: string;
        room_type: PortfolioProjectPublic['room_type'];
        year: number | null;
        description: string | null;
        ai_edited: boolean;
        first_published_at: string;
        cover_image_id: string | null;
        locality: LocalityRef | null;
        pro_id: string;
        pro_user_id: string;
        pro_slug: string;
        pro_name: string;
        pro_is_sample: boolean;
        categories: CategoryRef[] | null;
      }[]
    >`
      SELECT pp.id, pp.title, pp.room_type, pp.year, pp.description, pp.ai_edited,
             ${sql.unsafe(isoSql('pp.published_at'))} AS first_published_at, pp.cover_image_id,
             (SELECT json_build_object('id', l.id, 'slug', l.slug, 'name', l.name)
                FROM localities l WHERE l.id = pp.locality_id AND l.active) AS locality,
             pr.id AS pro_id, pr.user_id AS pro_user_id, pr.slug AS pro_slug, pr.display_name AS pro_name,
             pr.is_sample AS pro_is_sample,
             (SELECT json_agg(json_build_object('id', c.id, 'slug', c.slug, 'name', c.name)
                              ORDER BY (c.id = pr.primary_category_id) DESC, c.sort_order)
                FROM categories c
               WHERE c.status = 'active'
                 AND (c.requires_registration IS NULL OR pr.coa_checked_at IS NOT NULL)
                 AND (c.id = pr.primary_category_id
                   OR c.id IN (SELECT category_id FROM professional_categories
                               WHERE professional_id = pr.id))) AS categories
        FROM portfolio_projects pp
        JOIN professionals pr ON pr.id = pp.professional_id
        JOIN users u ON u.id = pr.user_id
       WHERE pp.id = ${id}
         AND ${sql.unsafe(projectPublicSql('pp', 'pr', 'u'))}
         AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}`;
    const primary = p?.categories?.[0];
    if (!p || !primary) throw notFound();

    const images = await sql<
      {
        id: string;
        caption: string | null;
        crop: PublicProjectImage['crop'];
        pair_key: string | null;
        pair_role: 'before' | 'after' | null;
        file: PublicFile;
      }[]
    >`
      SELECT pi.id, pi.caption, pi.crop, pi.pair_key, pi.pair_role,
             json_build_object('id', f.id, 'variants', f.variants, 'variants_meta', f.variants_meta) AS file
        FROM portfolio_images pi
        JOIN files f ON f.id = pi.file_id
        JOIN portfolio_projects pp ON pp.id = pi.project_id
        JOIN professionals pr ON pr.id = pp.professional_id
        JOIN users u ON u.id = pr.user_id
       WHERE pi.project_id = ${id} AND ${sql.unsafe(imagePublicSql('pi', 'f', 'pp', 'pr', 'u'))}
       ORDER BY pi.sort_order, pi.id`;
    // DISCOVERY-015 rule 1: a project with no public photo is not shown.
    if (images.length === 0) throw notFound();
    const partner = (img: (typeof images)[number]) =>
      img.pair_key ? images.find((o) => o.id !== img.id && o.pair_key === img.pair_key) : undefined;
    const out: PublicProjectImage[] = [];
    for (const [i, img] of images.entries()) {
      const alt = `Photo ${i + 1} of ${images.length}, ${p.title}`;
      const signed = await publicImage(this.storage, img.file, 'display', alt);
      if (!signed) continue;
      const other = partner(img);
      out.push({
        id: img.id,
        ...signed,
        caption: img.caption,
        crop: img.crop,
        pair:
          other && img.pair_key && img.pair_role
            ? { key: img.pair_key, role: img.pair_role, with_image_id: other.id }
            : null,
      });
    }
    const coverIsPublic = out.some((o) => o.id === p.cover_image_id);
    return {
      id: p.id,
      title: p.title,
      room_type: p.room_type,
      locality: p.locality,
      year: p.year,
      description: p.description,
      ai_edited: p.ai_edited,
      first_published_at: p.first_published_at,
      professional: {
        id: p.pro_id,
        slug: p.pro_slug,
        display_name: p.pro_name,
        primary_category: primary,
      },
      images: out,
      cover_image_id: coverIsPublic ? p.cover_image_id : (out[0]?.id ?? null),
      viewer: await this.projectViewer(actor, p.pro_id, p.pro_user_id, p.id),
      is_sample: p.pro_is_sample,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // H-10

  async home(userId: string): Promise<HomeFeed> {
    const sql = this.db.sql;
    const launch = await this.settings.get(
      SETTING.discoveryLaunch.key,
      SETTING.discoveryLaunch.schema,
    );
    const categories = await sql<(CategoryRef & { sort_order: number })[]>`
      SELECT c.id, c.slug, c.name, c.sort_order FROM categories c
       WHERE ${sql.unsafe(categoryListedSql('c', launch.min_public_per_category))}
       ORDER BY c.sort_order, c.name`;
    const [area] = await sql<{ locality: LocalityRef | null }[]>`
      SELECT (SELECT json_build_object('id', l.id, 'slug', l.slug, 'name', l.name)
                FROM localities l WHERE l.id = hp.locality_id AND l.active) AS locality
        FROM homeowner_profiles hp WHERE hp.user_id = ${userId}`;
    const locality = area?.locality ?? null;
    const { positions } = await pagePositions(
      sql,
      {
        categoryId: null,
        localityIds: locality ? [locality.id] : [],
        yearsMin: null,
        text: null,
        viewerId: userId,
      },
      null,
      10,
    );
    const professionals = await loadCards(
      sql,
      this.storage,
      positions.slice(0, 10).map((p) => p.id),
    );
    // H-11 (D-P8-40, D-P9-36): the homeowner's most recent conversations.
    const conversations = await this.recentConversations(userId, HOME_CONVERSATIONS);
    return {
      categories: categories.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        sort_order: c.sort_order,
      })),
      near_you: { locality, professionals },
      conversations,
      // Consultations and follow updates are cut (MVP-D-119).
      upcoming_consultations: [],
      updates: [],
      is_first_run: conversations.length === 0,
    };
  }

  /** The homeowner's most recent conversations (H-11): `GET /home` and `GET /home/continue` (A1). */
  async recentConversations(userId: string, limit: number): Promise<ConversationSummary[]> {
    const recent = (await this.db.db.execute(dsql`
      SELECT ${conversationColumns(userId)} ${CONVERSATION_JOINS}
       WHERE c.homeowner_user_id = ${userId}
       ORDER BY coalesce(c.last_message_at, c.created_at) DESC, c.id DESC
       LIMIT ${limit}`)) as unknown as ConversationRow[];
    return Promise.all(
      recent.map((r) => toSummary(r, { userId, side: 'homeowner', state: 'active' }, this.storage)),
    );
  }

  // ---------------------------------------------------------------------------------------------
  // The web's stable image URL (D-P8-21)

  /**
   * A 5-minute signed link for a public image, checked now: a ready photo of a public project,
   * or the approved cover of a public professional. Anything else is 404.
   */
  async imageLink(fileId: string, size: 'display' | 'thumb'): Promise<string> {
    const row = await this.publicFile(fileId);
    const signed = await publicImage(this.storage, row.file, size, '');
    if (!signed) throw notFound();
    return signed.url;
  }

  /**
   * The public file behind an image address, or 404: a photo of a published project of a public
   * verified professional (`imagePublicSql`), an approved cover of a public professional, or (TC3.3,
   * D-TC-47) the file of a library design members may see (`library_designs_eligible`, while
   * `features.studio` is on; `original` is never a public variant). The
   * check runs on every request, cached at the edge or not (MB-2 security rule). `files.visibility`
   * is not consulted: under D-RW-03 every object stays in the private bucket and no code sets a
   * file public, so "public" means "passes this eligibility rule" (D-MB2-10).
   */
  async publicFile(fileId: string): Promise<{ file: PublicFile; updatedAtMs: number }> {
    if (!UUID.test(fileId)) throw notFound();
    const sql = this.db.sql;
    const [row] = await sql<{ file: PublicFile; updated_ms: string }[]>`
      SELECT json_build_object('id', f.id, 'variants', f.variants, 'variants_meta', f.variants_meta) AS file,
             (extract(epoch FROM f.updated_at) * 1000)::bigint AS updated_ms
        FROM files f
       WHERE f.id = ${fileId}
         AND (EXISTS (SELECT 1 FROM portfolio_images pi
                        JOIN portfolio_projects pp ON pp.id = pi.project_id
                        JOIN professionals pr ON pr.id = pp.professional_id
                        JOIN users u ON u.id = pr.user_id
                       WHERE pi.file_id = f.id
                         AND ${sql.unsafe(imagePublicSql('pi', 'f', 'pp', 'pr', 'u'))}
                         AND ${sql.unsafe(professionalPublicSql('pr', 'u'))})
           OR (f.scan_status = 'clean' AND f.exif_stripped AND f.moderation_status = 'approved'
               AND f.deleted_at IS NULL
               AND EXISTS (SELECT 1 FROM professionals pr JOIN users u ON u.id = pr.user_id
                            WHERE pr.cover_file_id = f.id
                              AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}))
           OR (EXISTS (SELECT 1 FROM library_designs_eligible le WHERE le.file_id = f.id)
               AND coalesce((SELECT (s.value ->> 'enabled')::boolean FROM settings s
                              WHERE s.key = 'features.studio'), false)))`;
    if (!row) throw notFound();
    return { file: row.file, updatedAtMs: Number(row.updated_ms) };
  }

  /**
   * The P8 behaviour for any public variant: a fresh 5-minute signed link (the `redirect`
   * delivery mode and the legacy `display` and `thumb` 302). A saved crop wins for display and
   * thumb (D-P6-20).
   */
  async signedImageLink(fileId: string, variant: PublicVariant): Promise<string> {
    if (variant === 'display' || variant === 'thumb') return this.imageLink(fileId, variant);
    const { file } = await this.publicFile(fileId);
    const key = file.variants[variant];
    if (!key) throw notFound();
    return (await this.storage.signedRead(key, contentTypeOf(variant))).url;
  }

  /** The versioned address of a public derivative (MB-2): `/public/images/{id}/{variant}/{v}`. */
  async imageVersionPath(fileId: string, variant: PublicVariant): Promise<string> {
    const { file, updatedAtMs } = await this.publicFile(fileId);
    const served = servedVariant(file.variants, variant);
    if (!file.variants[served]) throw notFound();
    const meta = file.variants_meta[served as keyof typeof file.variants_meta];
    return `/api/v1/public/images/${fileId}/${variant}/${publicImageVersion(meta, updatedAtMs)}`;
  }

  /**
   * Bytes of an approved public derivative for the streamed route (MB-2, OD-04 option A). A wrong
   * version segment answers 404, so a stale cached address dies with the content it pointed to.
   * `etagOnly` skips the bucket read when the client already holds the current bytes.
   */
  async publicImageBytes(
    fileId: string,
    variant: PublicVariant,
    version: string,
    etagOnly = false,
  ): Promise<{ etag: string; contentType: string; bytes: Buffer | null }> {
    const { file, updatedAtMs } = await this.publicFile(fileId);
    const served = servedVariant(file.variants, variant);
    const key = file.variants[served];
    if (!key) throw notFound();
    const meta = file.variants_meta[served as keyof typeof file.variants_meta];
    const current = publicImageVersion(meta, updatedAtMs);
    if (current !== version) throw notFound();
    const etag = `"${variant}-${current}"`;
    const contentType = contentTypeOf(variant);
    if (etagOnly) return { etag, contentType, bytes: null };
    return { etag, contentType, bytes: await this.storage.read(key, PUBLIC_IMAGE_MAX_BYTES) };
  }

  private publicUrl(path: string): string {
    return `${this.env.PUBLIC_WEB_URL ?? ''}${path}`;
  }
}

/** H-11 shows up to this many conversations (an estimate from the sheet, D-P9-36). */
export const HOME_CONVERSATIONS = 3;

export interface ViewerConversation {
  id: string;
  status: ConversationStatus;
  /** Set for a declined pair: when the homeowner may enquire again (ENQUIRY-007). */
  reenquiryAfter: Date | null;
}

/**
 * Signed-in callers only (08 §2.5, D-P8-19). Saved professionals and follow are cut. A
 * professional viewer cannot enquire in that role (DISCOVERY-016): `can_contact` is false with
 * no reason, and the app offers the role switch. A homeowner's conversation with the professional
 * fills the conversation fields (P9): inside the re-enquiry wait contact is off with
 * `declined_wait`; a closed conversation cannot be contacted again. A block either way turns
 * contact off with `blocked` for both people, never saying which way (SAFETY-003, MVP-D-041).
 */
export function viewerOf(
  actor: Actor | undefined,
  ownerUserId: string,
  conversation: ViewerConversation | null = null,
  now = new Date(),
  facts: { blocked?: boolean; reportedAt?: string | null } = {},
): ProfileViewer | null {
  if (actor?.kind !== 'user') return null;
  const isSelf = actor.userId === ownerUserId;
  const restricted = actor.status !== 'active';
  const homeowner = actor.activeRole === 'homeowner';
  const waiting =
    conversation?.status === 'declined' &&
    conversation.reenquiryAfter !== null &&
    conversation.reenquiryAfter.getTime() > now.getTime();
  const closed = conversation?.status === 'closed';
  const blocked = facts.blocked === true && !isSelf;
  return {
    is_self: isSelf,
    saved: homeowner ? false : null,
    conversation_id: conversation?.id ?? null,
    conversation_status: conversation?.status ?? null,
    can_contact: homeowner && !isSelf && !restricted && !blocked && !waiting && !closed,
    contact_disabled_reason: isSelf
      ? 'own_profile'
      : restricted
        ? 'account_restricted'
        : blocked
          ? 'blocked'
          : waiting
            ? 'declined_wait'
            : null,
    reenquiry_after: waiting ? conversation.reenquiryAfter!.toISOString() : null,
    following: false,
    // The viewer's open report on this professional (D-P10-25), from phase 5.4.
    reported_at: facts.reportedAt ?? null,
  };
}
