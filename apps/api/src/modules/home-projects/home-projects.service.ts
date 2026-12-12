import { Inject, Injectable } from '@nestjs/common';
import {
  HomeProjectDesign,
  HomeRequirements,
  PlanBrief,
  type CreateHomeProject,
  type DuplicateHomeProject,
  type HomeProjectDetail,
  type HomeProjectList,
  type HomeProjectListQuery,
  type HomeProjectPlan,
  type HomeProjectSummary,
  type PlanStatusStep,
  type UpdateHomeProject,
} from '@tatva/contracts';
import { redactPersonal } from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { escapeLike } from '../../common/database/like';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { projectAccess, type ProjectNeed } from '../projects/project-access';
import { insertVersionRow, preparePlan, readStoredPlan } from '../plans/plan-store';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

interface ProjectRow {
  id: string;
  name: string;
  brief: unknown;
  requirements: unknown;
  design: unknown;
  archived_at: string | Date | null;
  updated_at: string | Date;
  owner_user_id: string;
  plan_count: number;
}

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/** The list cursor: the last row's `updated_at` and id. Unsigned: it only pages the caller's rows. */
const Cursor = z.object({ u: z.iso.datetime(), id: z.uuid() }).strict();
const encode = (u: string, id: string) =>
  Buffer.from(JSON.stringify({ u, id })).toString('base64url');
function decode(token: string): z.infer<typeof Cursor> {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(token, 'base64url').toString('utf8')));
  } catch {
    throw new ApiError('INVALID_CURSOR');
  }
}

/** A stored jsonb value read with its contract, or null when it no longer parses. */
/**
 * W1.10: requirement confirmations sit beside the design in `home_projects.design.confirmations`;
 * the design the editor reads and writes never carries them (its contract is strict).
 */
export function designOnly(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { confirmations: _kept, board_rows: _board, ...rest } = value as Record<string, unknown>;
  void _kept;
  void _board;
  return rest;
}

function readJson<T>(schema: z.ZodType<T>, value: unknown): T | null {
  if (value === null || value === undefined) return null;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * BF-081 (D-BF-0812, REVIEW): turn text is stored with phone numbers and email addresses removed,
 * as BF-070's design context does (`redactPersonal`).
 */
export function redactDesign(design: HomeProjectDesign): HomeProjectDesign {
  return {
    locks: design.locks,
    turns: design.turns.map((t) => ({ ...t, text: redactPersonal(t.text) })),
  };
}

/**
 * BF-081 running DS-009: home projects own plans. Every query carries the owner predicate and
 * `deleted_at IS NULL`; another member's project is 404, never 403. Archived projects are
 * read-only; a write inside one answers 409 PROJECT_ARCHIVED. Deleting soft-deletes the project
 * and its plans in one transaction; only the account deletion job removes rows for good.
 */
@Injectable()
export class HomeProjectsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async assertOn(): Promise<void> {
    const flag = await this.settings.get(SETTING.planFeatures.key, SETTING.planFeatures.schema);
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  private limits() {
    return this.settings.get(SETTING.homeProjectLimits.key, SETTING.homeProjectLimits.schema);
  }

  /**
   * G-10 task 6: every home-project route loads the project through `projectAccess` with the older
   * NOT_FOUND code. W0.03: the read (`GET /home-projects/:id`) takes `view`, so every member reads
   * the brief; every write keeps need `owner`, so a member still gets 404 there.
   */
  private async row(
    runner: Runner,
    me: string,
    id: string,
    lock = false,
    need: ProjectNeed = 'owner',
  ): Promise<ProjectRow> {
    const head = await projectAccess(runner, me, id, need, { lock, missing: 'NOT_FOUND' });
    const rows = (await runner.execute(sql`
      SELECT hp.id, hp.name, hp.brief, hp.requirements, hp.design, hp.archived_at, hp.updated_at,
             hp.owner_user_id,
             (SELECT count(*)::int FROM home_plans p
               WHERE p.project_id = hp.id AND p.deleted_at IS NULL) AS plan_count
        FROM home_projects hp
       WHERE hp.id = ${id} AND hp.owner_user_id = ${head.owner_user_id}
         AND hp.deleted_at IS NULL`)) as unknown as ProjectRow[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private summary(r: ProjectRow): HomeProjectSummary {
    return {
      id: r.id,
      name: r.name,
      archived: r.archived_at !== null,
      plan_count: Number(r.plan_count ?? 0),
      updated_at: iso(r.updated_at),
      cover: null,
    };
  }

  private async plans(runner: Runner, me: string, projectId: string): Promise<HomeProjectPlan[]> {
    const rows = (await runner.execute(sql`
      SELECT p.id, p.title, p.current_version, p.updated_at, p.project_id,
             p.based_on_plan_id,
             v.errors, v.warnings, v.status
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.project_id = ${projectId} AND p.owner_user_id = ${me} AND p.deleted_at IS NULL
       ORDER BY p.updated_at DESC, p.id DESC`)) as unknown as {
      id: string;
      title: string;
      current_version: number;
      updated_at: string | Date;
      project_id: string;
      based_on_plan_id: string | null;
      errors: number;
      warnings: number;
      status: PlanStatusStep;
    }[];
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      current_version: r.current_version,
      status: r.status,
      errors: r.errors,
      warnings: r.warnings,
      updated_at: iso(r.updated_at),
      project_id: r.project_id,
      based_on_plan_id: r.based_on_plan_id ?? null,
    }));
  }

  /**
   * W0.03: the brief, requirements and plans are read by every member role (`view`); every write
   * (update, archive, duplicate, delete, add a plan) still loads the row with `owner`.
   */
  private async detail(
    runner: Runner,
    me: string,
    id: string,
    need: ProjectNeed = 'owner',
  ): Promise<HomeProjectDetail> {
    const r = await this.row(runner, me, id, false, need);
    return {
      ...this.summary(r),
      brief: readJson(PlanBrief, r.brief),
      requirements: readJson(HomeRequirements, r.requirements),
      design: readJson(HomeProjectDesign, designOnly(r.design)),
      plans: await this.plans(runner, r.owner_user_id, id),
    };
  }

  async list(actor: UserActor, query: HomeProjectListQuery): Promise<HomeProjectList> {
    await this.assertOn();
    const limit = query.limit ?? 20;
    const archived = query.archived === 'true';
    const after = query.cursor ? decode(query.cursor) : null;
    // Universal search (dp-search): a name substring only; home projects are a small per-owner
    // list, so a plain escaped ILIKE needs no new index (no pg_trgm, no search_text column).
    const nameFilter = query.q
      ? sql`AND hp.name ILIKE ${`%${escapeLike(query.q)}%`}`
      : sql``;
    const rows = (await this.db.execute(sql`
      SELECT hp.id, hp.name, hp.archived_at, hp.updated_at,
             (SELECT count(*)::int FROM home_plans p
               WHERE p.project_id = hp.id AND p.deleted_at IS NULL) AS plan_count
        FROM home_projects hp
       WHERE hp.owner_user_id = ${actor.userId} AND hp.deleted_at IS NULL
         ${archived ? sql`` : sql`AND hp.archived_at IS NULL`}
         ${nameFilter}
         ${after ? sql`AND (hp.updated_at, hp.id) < (${after.u}::timestamptz, ${after.id}::uuid)` : sql``}
       ORDER BY hp.updated_at DESC, hp.id DESC
       LIMIT ${limit + 1}`)) as unknown as ProjectRow[];
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => this.summary(r)),
      next_cursor:
        rows.length > limit && last
          ? encode(new Date(last.updated_at).toISOString(), last.id)
          : null,
    };
  }

  async get(actor: UserActor, id: string): Promise<HomeProjectDetail> {
    await this.assertOn();
    return this.detail(this.db, actor.userId, id, 'view');
  }

  /** Counts the member's projects (archived included) under a lock on the user row. */
  private async assertRoomForProjects(tx: Tx, me: string, adding: number): Promise<void> {
    const limits = await this.limits();
    await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
    const [count] = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM home_projects
       WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
    if (Number(count?.n ?? 0) + adding > limits.projects_per_user)
      throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.projects_per_user });
  }

  /**
   * Inserts a project inside the caller's transaction (also used by `POST /plans` without a
   * project, which makes one named after the plan).
   */
  async insertProject(
    tx: Tx,
    me: string,
    input: Pick<CreateHomeProject, 'name' | 'brief' | 'requirements' | 'design'>,
  ): Promise<string> {
    await this.assertRoomForProjects(tx, me, 1);
    const [row] = (await tx.execute(sql`
      INSERT INTO home_projects (owner_user_id, name, brief, requirements, design)
      VALUES (${me}, ${input.name.slice(0, 80)},
              ${input.brief ? JSON.stringify(input.brief) : null}::jsonb,
              ${input.requirements ? JSON.stringify(input.requirements) : null}::jsonb,
              ${input.design ? JSON.stringify(redactDesign(input.design)) : null}::jsonb)
      RETURNING id`)) as unknown as { id: string }[];
    return row!.id;
  }

  async create(actor: UserActor, body: CreateHomeProject): Promise<HomeProjectDetail> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const id = await this.insertProject(tx, actor.userId, body);
      return this.detail(tx, actor.userId, id);
    });
  }

  async update(actor: UserActor, id: string, body: UpdateHomeProject): Promise<HomeProjectDetail> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const row = await this.row(tx, actor.userId, id, true);
      if (row.archived_at) throw new ApiError('PROJECT_ARCHIVED');
      const set = (v: unknown) => (v === null ? null : JSON.stringify(v));
      await tx.execute(sql`
        UPDATE home_projects SET
          name = ${body.name ?? row.name},
          brief = ${body.brief === undefined ? sql`brief` : sql`${set(body.brief)}::jsonb`},
          requirements = ${body.requirements === undefined ? sql`requirements` : sql`${set(body.requirements)}::jsonb`},
          design = ${
            body.design === undefined
              ? sql`design`
              : body.design
                ? // W1.10: a design save keeps the requirement confirmations stored beside it.
                  sql`${set(redactDesign(body.design))}::jsonb ||
                      jsonb_build_object('confirmations', coalesce(design -> 'confirmations', '[]'::jsonb),
                                         'board_rows', coalesce(design -> 'board_rows', '[]'::jsonb))`
                : sql`NULL`
          }
         WHERE id = ${id} AND owner_user_id = ${actor.userId}`);
      return this.detail(tx, actor.userId, id);
    });
  }

  async archive(actor: UserActor, id: string, archived: boolean): Promise<HomeProjectDetail> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      await this.row(tx, actor.userId, id, true);
      await tx.execute(sql`
        UPDATE home_projects SET archived_at = ${archived ? sql`COALESCE(archived_at, now())` : sql`NULL`}
         WHERE id = ${id} AND owner_user_id = ${actor.userId}`);
      return this.detail(tx, actor.userId, id);
    });
  }

  /**
   * Copies the project and, for each live plan, a new plan whose version 1 is the source's current
   * scene passed through `preparePlan` (reviews dropped, provenance recomputed). Earlier
   * versions are not copied. One transaction; refuses with DESIGN_LIMIT_REACHED past a limit.
   */
  async duplicate(
    actor: UserActor,
    id: string,
    body: DuplicateHomeProject,
  ): Promise<HomeProjectDetail> {
    await this.assertOn();
    const me = actor.userId;
    const planLimits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    return this.db.transaction(async (tx) => {
      const src = await this.row(tx, me, id, true);
      const plans = (await tx.execute(sql`
        SELECT p.id, p.title, v.scene
          FROM home_plans p
          JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
         WHERE p.project_id = ${id} AND p.owner_user_id = ${me} AND p.deleted_at IS NULL
         ORDER BY p.created_at, p.id`)) as unknown as {
        id: string;
        title: string;
        scene: unknown;
      }[];
      const name = body.name ?? `Copy of ${src.name}`.slice(0, 80);
      const newId = await this.insertProject(tx, me, {
        name,
        brief: readJson(PlanBrief, src.brief) ?? undefined,
        requirements: readJson(HomeRequirements, src.requirements) ?? undefined,
        design: readJson(HomeProjectDesign, designOnly(src.design)) ?? undefined,
      });
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM home_plans WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as {
        n: number;
      }[];
      if (Number(count?.n ?? 0) + plans.length > planLimits.plans_per_user)
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: planLimits.plans_per_user });
      for (const p of plans) {
        const ready = preparePlan(readStoredPlan(p.id, p.scene), 1, []);
        const [row] = (await tx.execute(sql`
          INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
          VALUES (${me}, ${newId}, ${ready.scene.name}, 1) RETURNING id`)) as unknown as {
          id: string;
        }[];
        await insertVersionRow(tx, row!.id, 1, ready, me, { kind: 'duplicate' });
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'home_project.duplicate',
        entityType: 'home_project',
        entityId: newId,
        after: { from: id, plans: plans.length },
      });
      return this.detail(tx, me, newId);
    });
  }

  async remove(actor: UserActor, id: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      const row = await this.row(tx, actor.userId, id, true);
      await tx.execute(sql`
        UPDATE home_plans SET deleted_at = now()
         WHERE project_id = ${id} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`);
      await tx.execute(sql`
        UPDATE home_projects SET deleted_at = now() WHERE id = ${id} AND owner_user_id = ${actor.userId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'home_project.delete',
        entityType: 'home_project',
        entityId: id,
        after: { plans: Number(row.plan_count ?? 0) },
      });
    });
  }

  /**
   * For `POST /plans` with a project: the project must be the caller's, live and not archived,
   * with room for one more plan. Locks the project row.
   */
  async assertCanAddPlan(tx: Tx, me: string, projectId: string): Promise<void> {
    const row = await this.row(tx, me, projectId, true);
    if (row.archived_at) throw new ApiError('PROJECT_ARCHIVED');
    const limits = await this.limits();
    if (Number(row.plan_count ?? 0) >= limits.plans_per_project)
      throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.plans_per_project });
  }
}
