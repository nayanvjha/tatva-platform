import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminStyle,
  AdminStylesQuery,
  CreateStyle,
  RetireStyle,
  UpdateStyle,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';

interface StyleRow {
  id: string;
  slug: string;
  name: string;
  descriptor: string | null;
  status: 'draft' | 'active' | 'inactive';
  sort_order: number;
  replacement_id: string | null;
  introduced_in: number;
  retired_in: number | null;
  projects_count: number;
  updated_at: string | Date;
}

const iso = (d: string | Date) => new Date(d).toISOString();

function toStyle(r: StyleRow): AdminStyle {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    descriptor: r.descriptor,
    status: r.status,
    sort_order: Number(r.sort_order),
    replacement_id: r.replacement_id,
    introduced_in: Number(r.introduced_in),
    retired_in: r.retired_in === null ? null : Number(r.retired_in),
    projects_count: Number(r.projects_count),
    updated_at: iso(r.updated_at),
  };
}

const UNIQUE_VIOLATION = '23505';
const pgCode = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
};

/**
 * MB-6 styles administration (prompt 07 section 5.1, ADM-14 pattern). Ops create and edit drafts;
 * a super admin publishes (draft to active, one `taxonomy_versions` row) and retires (active to
 * inactive, moving the projects to the replacement). The two-styles-per-project limit stays with
 * the portfolio service and the 0017 trigger.
 */
@Injectable()
export class StylesAdminService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private async rows(run: Pick<Tx, 'execute'>, where = sql`TRUE`): Promise<StyleRow[]> {
    return (await run.execute(sql`
      SELECT s.id, s.slug::text AS slug, s.name, s.descriptor, s.status::text AS status,
             s.sort_order, s.replacement_id, s.introduced_in, s.retired_in, s.updated_at,
             (SELECT count(*)::int FROM portfolio_project_styles ps WHERE ps.style_id = s.id)
               AS projects_count
        FROM styles s
       WHERE ${where}
       ORDER BY s.sort_order, s.name`)) as unknown as StyleRow[];
  }

  private async one(tx: Tx, id: string, lock = false): Promise<StyleRow> {
    if (lock) await tx.execute(sql`SELECT id FROM styles WHERE id = ${id} FOR UPDATE`);
    const [row] = await this.rows(tx, sql`s.id = ${id}`);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  async list(query: AdminStylesQuery): Promise<AdminStyle[]> {
    const where = query.status ? sql`s.status = ${query.status}::style_status` : sql`TRUE`;
    return (await this.rows(this.db.db, where)).map(toStyle);
  }

  async create(staff: StaffActor, body: CreateStyle, reason: string): Promise<AdminStyle> {
    try {
      return await this.db.db.transaction(async (tx) => {
        const [current] = (await tx.execute(
          sql`SELECT coalesce(max(version), 1)::int AS v FROM taxonomy_versions`,
        )) as unknown as { v: number }[];
        const [created] = (await tx.execute(sql`
          INSERT INTO styles (slug, name, descriptor, status, sort_order, introduced_in)
          VALUES (${body.slug}, ${body.name}, ${body.descriptor ?? null}, 'draft',
                  ${body.sort_order ?? 0}, ${current!.v})
          RETURNING id`)) as unknown as { id: string }[];
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'style.create',
          entityType: 'style',
          entityId: created!.id,
          after: { slug: body.slug, name: body.name, status: 'draft' },
        });
        return toStyle(await this.one(tx, created!.id));
      });
    } catch (err) {
      if (pgCode(err) === UNIQUE_VIOLATION) throw new ApiError('ALREADY_EXISTS', { field: 'slug' });
      throw err;
    }
  }

  async update(
    staff: StaffActor,
    id: string,
    body: UpdateStyle,
    reason: string,
  ): Promise<AdminStyle> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.one(tx, id, true);
      // Ops edit drafts; an active or retired style's name is the public label, so only a super
      // admin may change it (the ADM-14 rule for published categories).
      if (before.status !== 'draft' && staff.role !== 'super_admin') {
        throw new ApiError('STAFF_ROLE_REQUIRED');
      }
      await tx.execute(sql`
        UPDATE styles SET
          name = coalesce(${body.name ?? null}, name),
          descriptor = ${body.descriptor === undefined ? sql`descriptor` : sql`${body.descriptor}`},
          sort_order = coalesce(${body.sort_order ?? null}, sort_order)
        WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'style.update',
        entityType: 'style',
        entityId: id,
        before: { name: before.name, descriptor: before.descriptor, sort_order: before.sort_order },
        after: body,
      });
      return toStyle(await this.one(tx, id));
    });
  }

  /** Draft to active, writing the next `taxonomy_versions` row with the reason as changelog. */
  async publish(staff: StaffActor, id: string, reason: string): Promise<AdminStyle> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.one(tx, id, true);
      if (before.status !== 'draft') throw new ApiError('INVALID_STATE');
      await tx.execute(sql`LOCK TABLE taxonomy_versions IN SHARE ROW EXCLUSIVE MODE`);
      const [next] = (await tx.execute(sql`
        INSERT INTO taxonomy_versions (version, published_by, changelog)
        SELECT coalesce(max(version), 0) + 1, ${staff.staffId}, ${`Style published: ${before.name}. ${reason}`}
          FROM taxonomy_versions
        RETURNING version`)) as unknown as { version: number }[];
      await tx.execute(sql`
        UPDATE styles SET status = 'active', introduced_in = ${next!.version} WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'style.publish',
        entityType: 'style',
        entityId: id,
        before: { status: 'draft' },
        after: { status: 'active', version: next!.version },
      });
      return toStyle(await this.one(tx, id));
    });
  }

  /**
   * Active to inactive. While projects use the style a replacement is required (409 STYLE_IN_USE
   * without one); the projects move to it, keeping each project at two styles at most.
   */
  async retire(
    staff: StaffActor,
    id: string,
    body: RetireStyle,
    reason: string,
  ): Promise<AdminStyle> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.one(tx, id, true);
      if (before.status !== 'active') throw new ApiError('INVALID_STATE');
      const replacementId = body.replacement_id ?? null;
      if (replacementId === id) throw new ApiError('VALIDATION_FAILED');
      if (replacementId) {
        const [rep] = (await tx.execute(
          sql`SELECT status::text AS status FROM styles WHERE id = ${replacementId} FOR UPDATE`,
        )) as unknown as { status: string }[];
        if (!rep) throw new ApiError('NOT_FOUND');
        if (rep.status !== 'active') throw new ApiError('STYLE_NOT_ACTIVE');
      } else if (before.projects_count > 0) {
        throw new ApiError('STYLE_IN_USE', { projects_count: before.projects_count });
      }
      let moved = 0;
      if (replacementId) {
        // Drop the old tag first so the 0017 trigger sees at most one other style, then add the
        // replacement where the project does not carry it already.
        const projects = (await tx.execute(sql`
          DELETE FROM portfolio_project_styles WHERE style_id = ${id}
          RETURNING project_id`)) as unknown as { project_id: string }[];
        for (const p of projects) {
          await tx.execute(sql`
            INSERT INTO portfolio_project_styles (project_id, style_id)
            VALUES (${p.project_id}, ${replacementId})
            ON CONFLICT DO NOTHING`);
        }
        moved = projects.length;
      }
      await tx.execute(sql`LOCK TABLE taxonomy_versions IN SHARE ROW EXCLUSIVE MODE`);
      const [next] = (await tx.execute(sql`
        INSERT INTO taxonomy_versions (version, published_by, changelog)
        SELECT coalesce(max(version), 0) + 1, ${staff.staffId}, ${`Style retired: ${before.name}. ${reason}`}
          FROM taxonomy_versions
        RETURNING version`)) as unknown as { version: number }[];
      await tx.execute(sql`
        UPDATE styles SET status = 'inactive', retired_in = ${next!.version},
                          replacement_id = ${replacementId}
         WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'style.retire',
        entityType: 'style',
        entityId: id,
        before: { status: 'active' },
        after: { status: 'inactive', replacement_id: replacementId, projects_moved: moved },
      });
      return toStyle(await this.one(tx, id));
    });
  }
}
