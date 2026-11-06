import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminStudioCandidateList,
  AdminStudioCandidatesQuery,
  AdminStudioCategory,
  AdminStudioDesign,
  AdminStudioDesignList,
  AdminStudioDesignsQuery,
  CreateStudioCategory,
  CreateStudioDesign,
  RoomType,
  StudioCategoryStatus,
  StudioDesignStatus,
  UpdateStudioCategory,
  UpdateStudioDesign,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { FeedOrderRefresh } from '../../common/jobs/feed-order-refresh';
import { DB } from '../../infra/infra.module';

const PAGE = 50;
const UNIQUE_VIOLATION = '23505';
const pgCode = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
};
const iso = (d: string | Date) => new Date(d).toISOString();
/** A room-type array as one bound literal (values are enum-checked by the contract). */
const rooms = (r: readonly RoomType[]) => sql`${`{${r.join(',')}}`}::room_type[]`;

interface DesignRow {
  id: string;
  status: StudioDesignStatus;
  title: string;
  summary: string | null;
  portfolio_image_id: string;
  is_seed: boolean;
  published_at: string | Date | null;
  updated_at: string | Date;
  category_id: string;
  category_slug: string;
  category_name: string;
  category_status: StudioCategoryStatus;
  eligible: boolean;
  project_title: string;
  professional_name: string | null;
  room_type: RoomType | null;
}

interface CategoryRow {
  id: string;
  slug: string;
  name: string;
  descriptor: string | null;
  room_types: RoomType[];
  status: StudioCategoryStatus;
  sort_order: number;
  designs_count: number;
  published_count: number;
  updated_at: string | Date;
}

function toDesign(r: DesignRow): AdminStudioDesign {
  return {
    id: r.id,
    status: r.status,
    title: r.title,
    summary: r.summary,
    category: {
      id: r.category_id,
      slug: r.category_slug,
      name: r.category_name,
      status: r.category_status,
    },
    portfolio_image_id: r.portfolio_image_id,
    eligible: r.eligible,
    project_title: r.project_title,
    professional_name: r.professional_name,
    room_type: r.room_type,
    is_seed: r.is_seed,
    published_at: r.published_at === null ? null : iso(r.published_at),
    updated_at: iso(r.updated_at),
  };
}

function toCategory(r: CategoryRow): AdminStudioCategory {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    descriptor: r.descriptor,
    room_types: r.room_types,
    status: r.status,
    sort_order: Number(r.sort_order),
    designs_count: Number(r.designs_count),
    published_count: Number(r.published_count),
    updated_at: iso(r.updated_at),
  };
}

/** Is the photo in Ideas right now (the single rule, D-TC-21)? */
const eligibleSql = (imageId: SQL | string) =>
  sql`EXISTS (SELECT 1 FROM ideas_eligible e WHERE e.idea_id = ${imageId})`;

/**
 * Studio curation (TC-2, TC2.4; D-TC-14, D-TC-22 to D-TC-25). Operations make designs over photos
 * in Ideas, edit them, publish and hide them, and keep draft categories; a Super admin publishes
 * and retires categories and renames a live one. Every write rebuilds the design's search text
 * with the one builder (`studio_search_text`, D-TC-13) and writes one audit row with the reason.
 * Member routes read `studio_designs` directly, so a publish or a hide shows at once.
 */
@Injectable()
export class StudioAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly feedOrder: FeedOrderRefresh,
  ) {}

  // ------------------------------------------------------------------------------------------
  // Designs
  // ------------------------------------------------------------------------------------------

  private async designRows(
    run: Pick<Tx, 'execute'>,
    where: SQL,
    tail: SQL = sql``,
  ): Promise<DesignRow[]> {
    return (await run.execute(sql`
      SELECT d.id, d.status::text AS status, d.title, d.summary, d.portfolio_image_id, d.is_seed,
             d.published_at, d.updated_at,
             c.id AS category_id, c.slug::text AS category_slug, c.name AS category_name,
             c.status::text AS category_status,
             ${eligibleSql(sql`d.portfolio_image_id`)} AS eligible,
             pp.title AS project_title,
             coalesce(pr.business_name, pr.display_name) AS professional_name,
             coalesce(pi.room_type, pp.room_type)::text AS room_type
        FROM studio_designs d
        JOIN studio_categories c ON c.id = d.category_id
        JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
        JOIN portfolio_projects pp ON pp.id = pi.project_id
        JOIN professionals pr ON pr.id = pp.professional_id
       WHERE d.source_kind = 'idea' AND ${where}
       ${tail}`)) as unknown as DesignRow[];
  }

  private async design(tx: Tx, id: string, lock = false): Promise<DesignRow> {
    if (lock) await tx.execute(sql`SELECT id FROM studio_designs WHERE id = ${id} FOR UPDATE`);
    const [row] = await this.designRows(tx, sql`d.id = ${id}`);
    if (!row) throw new ApiError('STUDIO_DESIGN_NOT_FOUND');
    return row;
  }

  /** Category by slug for a design write: unknown is 404, retired takes no designs. */
  private async categoryFor(
    tx: Tx,
    slug: string,
  ): Promise<{ id: string; status: StudioCategoryStatus }> {
    const [c] = (await tx.execute(sql`
      SELECT id, status::text AS status FROM studio_categories WHERE slug = ${slug}
         FOR SHARE`)) as unknown as { id: string; status: StudioCategoryStatus }[];
    if (!c) throw new ApiError('STUDIO_CATEGORY_NOT_FOUND');
    if (c.status === 'inactive') throw new ApiError('STUDIO_CATEGORY_NOT_ACTIVE');
    return c;
  }

  private rebuildSearch(tx: Tx, where: SQL) {
    return tx.execute(
      sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE ${where}`,
    );
  }

  private snapshot(r: DesignRow) {
    return { title: r.title, summary: r.summary, category: r.category_slug, status: r.status };
  }

  async listDesigns(query: AdminStudioDesignsQuery): Promise<AdminStudioDesignList> {
    const byCategory = query.category
      ? sql`d.category_id = (SELECT id FROM studio_categories WHERE slug = ${query.category})`
      : sql`TRUE`;
    const byStatus = query.status
      ? sql`d.status = ${query.status}::studio_design_status`
      : sql`TRUE`;
    const offset = (query.page - 1) * PAGE;
    const rows = await this.designRows(
      this.db.db,
      sql`${byCategory} AND ${byStatus}`,
      sql`ORDER BY d.updated_at DESC, d.id DESC LIMIT ${PAGE} OFFSET ${offset}`,
    );
    const counted = (await this.db.db.execute(sql`
      SELECT d.status::text AS status, count(*)::int AS n
        FROM studio_designs d
       WHERE d.source_kind = 'idea' AND ${byCategory}
       GROUP BY d.status`)) as unknown as { status: StudioDesignStatus; n: number }[];
    const counts = { draft: 0, published: 0, hidden: 0 };
    for (const c of counted) counts[c.status] = Number(c.n);
    const total = query.status
      ? counts[query.status]
      : counts.draft + counts.published + counts.hidden;
    return { data: rows.map(toDesign), total, page: query.page, counts };
  }

  async candidates(query: AdminStudioCandidatesQuery): Promise<AdminStudioCandidateList> {
    const byRoom = query.room ? sql`e.room_type = ${query.room}::room_type` : sql`TRUE`;
    const offset = (query.page - 1) * PAGE;
    const rows = (await this.db.db.execute(sql`
      SELECT e.idea_id, pp.title AS project_title,
             coalesce(pr.business_name, pr.display_name) AS professional_name,
             e.room_type::text AS room_type, e.caption, e.published_at,
             count(*) OVER ()::int AS total
        FROM ideas_eligible e
        JOIN portfolio_projects pp ON pp.id = e.project_id
        JOIN professionals pr ON pr.id = e.professional_id
       WHERE ${byRoom}
         AND NOT EXISTS (SELECT 1 FROM studio_designs d WHERE d.portfolio_image_id = e.idea_id)
       ORDER BY e.published_at DESC, e.project_id, e.sort_order, e.idea_id
       LIMIT ${PAGE} OFFSET ${offset}`)) as unknown as {
      idea_id: string;
      project_title: string;
      professional_name: string | null;
      room_type: RoomType | null;
      caption: string | null;
      published_at: string | Date;
      total: number;
    }[];
    return {
      data: rows.map((r) => ({
        portfolio_image_id: r.idea_id,
        project_title: r.project_title,
        professional_name: r.professional_name,
        room_type: r.room_type,
        caption: r.caption,
        published_at: iso(r.published_at),
      })),
      total: rows[0] ? Number(rows[0].total) : 0,
      page: query.page,
    };
  }

  async createDesign(
    staff: StaffActor,
    body: CreateStudioDesign,
    reason: string,
  ): Promise<AdminStudioDesign> {
    try {
      return await this.db.db.transaction(async (tx) => {
        const category = await this.categoryFor(tx, body.category_slug);
        const [ok] = (await tx.execute(
          sql`SELECT ${eligibleSql(body.portfolio_image_id)} AS eligible`,
        )) as unknown as { eligible: boolean }[];
        if (!ok?.eligible) throw new ApiError('STUDIO_IDEA_NOT_ELIGIBLE');
        const [created] = (await tx.execute(sql`
          INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary,
                                      status, created_by_staff)
          VALUES ('idea', ${body.portfolio_image_id}, ${category.id}, ${body.title},
                  ${body.summary ?? null}, 'draft', ${staff.staffId})
          RETURNING id`)) as unknown as { id: string }[];
        await this.rebuildSearch(tx, sql`id = ${created!.id}`);
        const row = await this.design(tx, created!.id);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'studio.design.create',
          entityType: 'studio_design',
          entityId: row.id,
          after: { ...this.snapshot(row), portfolio_image_id: row.portfolio_image_id },
        });
        return toDesign(row);
      });
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) throw new ApiError('STUDIO_DESIGN_EXISTS');
      throw err;
    }
  }

  async updateDesign(
    staff: StaffActor,
    id: string,
    body: UpdateStudioDesign,
    reason: string,
  ): Promise<AdminStudioDesign> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.design(tx, id, true);
      let categoryId = before.category_id;
      if (body.category_slug !== undefined) {
        const category = await this.categoryFor(tx, body.category_slug);
        // A published design stays in a category members can see (D-TC-24).
        if (before.status === 'published' && category.status !== 'active') {
          throw new ApiError('STUDIO_CATEGORY_NOT_ACTIVE');
        }
        categoryId = category.id;
      }
      await tx.execute(sql`
        UPDATE studio_designs SET
          title = coalesce(${body.title ?? null}, title),
          summary = ${body.summary === undefined ? sql`summary` : sql`${body.summary}`},
          category_id = ${categoryId}
        WHERE id = ${id}`);
      await this.rebuildSearch(tx, sql`id = ${id}`);
      const after = await this.design(tx, id);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'studio.design.update',
        entityType: 'studio_design',
        entityId: id,
        before: this.snapshot(before),
        after: this.snapshot(after),
      });
      return toDesign(after);
    });
  }

  /**
   * Draft or hidden to published. The photo must be in Ideas and the category active. The first
   * publish sets `published_at`; a later one keeps it, so nobody can bump a design to the top.
   */
  async publishDesign(staff: StaffActor, id: string, reason: string): Promise<AdminStudioDesign> {
    const published = await this.db.db.transaction(async (tx) => {
      const before = await this.design(tx, id, true);
      if (before.status === 'published') throw new ApiError('INVALID_STATE');
      if (!before.eligible) throw new ApiError('STUDIO_IDEA_NOT_ELIGIBLE');
      // Share-lock the category so a retire cannot pass between this check and the publish.
      const [category] = (await tx.execute(sql`
        SELECT status::text AS status FROM studio_categories WHERE id = ${before.category_id}
           FOR SHARE`)) as unknown as { status: StudioCategoryStatus }[];
      if (category?.status !== 'active') throw new ApiError('STUDIO_CATEGORY_NOT_ACTIVE');
      await tx.execute(sql`
        UPDATE studio_designs
           SET status = 'published', published_at = coalesce(published_at, now())
         WHERE id = ${id}`);
      await this.rebuildSearch(tx, sql`id = ${id}`);
      const after = await this.design(tx, id);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'studio.design.publish',
        entityType: 'studio_design',
        entityId: id,
        before: { status: before.status },
        after: { status: 'published', published_at: after.published_at && iso(after.published_at) },
      });
      return toDesign(after);
    });
    // J-23 (TC14.3): one debounced refresh of the Ideas order keys.
    await this.feedOrder.request();
    return published;
  }

  /** Published to hidden: gone from every member route at once. */
  async hideDesign(staff: StaffActor, id: string, reason: string): Promise<AdminStudioDesign> {
    const hidden = await this.db.db.transaction(async (tx) => {
      const before = await this.design(tx, id, true);
      if (before.status !== 'published') throw new ApiError('INVALID_STATE');
      await tx.execute(sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${id}`);
      await this.rebuildSearch(tx, sql`id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'studio.design.hide',
        entityType: 'studio_design',
        entityId: id,
        before: { status: 'published' },
        after: { status: 'hidden' },
      });
      return toDesign(await this.design(tx, id));
    });
    // J-23 (TC14.3): one debounced refresh of the Ideas order keys.
    await this.feedOrder.request();
    return hidden;
  }

  // ------------------------------------------------------------------------------------------
  // Categories
  // ------------------------------------------------------------------------------------------

  private async categoryRows(run: Pick<Tx, 'execute'>, where: SQL = sql`TRUE`) {
    return (await run.execute(sql`
      SELECT c.id, c.slug::text AS slug, c.name, c.descriptor, c.room_types::text[] AS room_types,
             c.status::text AS status, c.sort_order, c.updated_at,
             (SELECT count(*)::int FROM studio_designs d WHERE d.category_id = c.id) AS designs_count,
             (SELECT count(*)::int FROM studio_designs d
               WHERE d.category_id = c.id AND d.status = 'published') AS published_count
        FROM studio_categories c
       WHERE ${where}
       ORDER BY c.sort_order, c.name`)) as unknown as CategoryRow[];
  }

  private async category(tx: Tx, id: string, lock = false): Promise<CategoryRow> {
    if (lock) await tx.execute(sql`SELECT id FROM studio_categories WHERE id = ${id} FOR UPDATE`);
    const [row] = await this.categoryRows(tx, sql`c.id = ${id}`);
    if (!row) throw new ApiError('STUDIO_CATEGORY_NOT_FOUND');
    return row;
  }

  private categorySnapshot(r: CategoryRow) {
    return {
      name: r.name,
      descriptor: r.descriptor,
      room_types: r.room_types,
      sort_order: Number(r.sort_order),
      status: r.status,
    };
  }

  async listCategories(): Promise<AdminStudioCategory[]> {
    return (await this.categoryRows(this.db.db)).map(toCategory);
  }

  async createCategory(
    staff: StaffActor,
    body: CreateStudioCategory,
    reason: string,
  ): Promise<AdminStudioCategory> {
    try {
      return await this.db.db.transaction(async (tx) => {
        // A new category goes to the end unless staff place it.
        const order =
          body.sort_order === undefined
            ? sql`(SELECT coalesce(max(sort_order), 0) + 10 FROM studio_categories)`
            : sql`${body.sort_order}`;
        const [created] = (await tx.execute(sql`
          INSERT INTO studio_categories (slug, name, descriptor, room_types, status, sort_order)
          VALUES (${body.slug}, ${body.name}, ${body.descriptor ?? null}, ${rooms(body.room_types)},
                  'draft', ${order})
          RETURNING id`)) as unknown as { id: string }[];
        const row = await this.category(tx, created!.id);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'studio.category.create',
          entityType: 'studio_category',
          entityId: row.id,
          after: { slug: row.slug, ...this.categorySnapshot(row) },
        });
        return toCategory(row);
      });
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) throw new ApiError('STUDIO_CATEGORY_EXISTS');
      throw err;
    }
  }

  /**
   * Operations edit a draft fully and a live category's descriptor, rooms and order; the name of a
   * live category is what members read, so only a Super admin changes it (the ADM-14 rule, as for
   * styles; D-TC-25). A rename rebuilds the search text of every design in the category.
   */
  async updateCategory(
    staff: StaffActor,
    id: string,
    body: UpdateStudioCategory,
    reason: string,
  ): Promise<AdminStudioCategory> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.category(tx, id, true);
      if (before.status === 'inactive') throw new ApiError('INVALID_STATE');
      const renaming = body.name !== undefined && body.name !== before.name;
      if (renaming && before.status !== 'draft' && staff.role !== 'super_admin') {
        throw new ApiError('STAFF_ROLE_REQUIRED');
      }
      await tx.execute(sql`
        UPDATE studio_categories SET
          name = coalesce(${body.name ?? null}, name),
          descriptor = ${body.descriptor === undefined ? sql`descriptor` : sql`${body.descriptor}`},
          room_types = ${body.room_types === undefined ? sql`room_types` : rooms(body.room_types)},
          sort_order = coalesce(${body.sort_order ?? null}, sort_order)
        WHERE id = ${id}`);
      if (renaming) await this.rebuildSearch(tx, sql`category_id = ${id}`);
      const after = await this.category(tx, id);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'studio.category.update',
        entityType: 'studio_category',
        entityId: id,
        before: this.categorySnapshot(before),
        after: this.categorySnapshot(after),
      });
      return toCategory(after);
    });
  }

  /** Draft to active: members see it in the Studio chips. */
  async publishCategory(
    staff: StaffActor,
    id: string,
    reason: string,
  ): Promise<AdminStudioCategory> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.category(tx, id, true);
      if (before.status !== 'draft') throw new ApiError('INVALID_STATE');
      await tx.execute(sql`UPDATE studio_categories SET status = 'active' WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'studio.category.publish',
        entityType: 'studio_category',
        entityId: id,
        before: { status: 'draft' },
        after: { status: 'active' },
      });
      return toCategory(await this.category(tx, id));
    });
  }

  /**
   * Active to retired. Refused while published designs use it (hide or move them first, D-TC-24);
   * draft and hidden designs stay in it and cannot be published there again.
   */
  async retireCategory(
    staff: StaffActor,
    id: string,
    reason: string,
  ): Promise<AdminStudioCategory> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.category(tx, id, true);
      if (before.status !== 'active') throw new ApiError('INVALID_STATE');
      if (Number(before.published_count) > 0) {
        throw new ApiError('STUDIO_CATEGORY_IN_USE', {
          published_count: Number(before.published_count),
        });
      }
      await tx.execute(sql`UPDATE studio_categories SET status = 'inactive' WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'studio.category.retire',
        entityType: 'studio_category',
        entityId: id,
        before: { status: 'active' },
        after: { status: 'inactive' },
      });
      return toCategory(await this.category(tx, id));
    });
  }
}
