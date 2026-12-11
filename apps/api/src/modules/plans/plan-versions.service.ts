import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateAlternative,
  type PlanComparison,
  type PlanDetail,
  type PlanFinding,
  type PlanScene,
  type PlanStatusStep,
  type CreatePlanCheckpoint,
  type Lock,
  type PlanVersionDetailWithLocks,
  type PlanVersionKind,
  type PlanVersionList,
  type PlanVersionListQuery,
  type PlanVersionSummary,
  type RestorePlanVersion,
} from '@tatva/contracts';
import { comparePlans, statusLadder, withPartSpecHashes } from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { planAccess, type PlanNeed } from './plan-access';
import { assertLocksKept, insertVersionRow, preparePlan, readStoredPlan } from './plan-store';
import { PlansService } from './plans.service';

interface VersionRow {
  version: number;
  kind: PlanVersionKind;
  note: string | null;
  status: PlanStatusStep;
  errors: number;
  warnings: number;
  created_by: string;
  created_at: string | Date;
  restored_from: number | null;
  /** W1.08: the checkpoint's name. */
  label?: string | null;
  /** BF-140 / DS-059 item 11: the author's name, for "first name" labels on shared plans. */
  author_name?: string | null;
  author_gone?: boolean | null;
}

interface HeadRow {
  id: string;
  title: string;
  current_version: number;
  project_id: string | null;
  project_archived: boolean | null;
}

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const LETTERS = 'BCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * BF-081 running DS-011: version history, restore, alternatives and compare. BF-140 / DS-059: the
 * plan is loaded through `planAccess` with each route's need; a plan the person is not on is 404. Versions are insert-only: there is no route or method here that
 * edits or deletes one. Restore re-runs `preparePlan` with the plan's current kept reviews, so a
 * restored version never carries review entries or provenance it did not earn.
 */
@Injectable()
export class PlanVersionsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly plans: PlansService,
    private readonly flags: FeatureFlagsService,
  ) {}

  /**
   * AHS-P03.6: the part section of a comparison follows `part_model`. Off: `parts` is left out, so
   * the answer is the DS-011 shape. On: each piece's spec hashes are filled. No artefact is read.
   */
  static async withParts(
    c: PlanComparison,
    a: PlanScene,
    b: PlanScene,
    on: boolean,
  ): Promise<PlanComparison> {
    if (!on) {
      if (!('parts' in c)) return c;
      const rest = { ...c };
      delete rest.parts;
      return rest;
    }
    return withPartSpecHashes(c, a, b);
  }

  private async comparison(
    a: PlanScene,
    b: PlanScene,
    va: { findings: PlanFinding[] | null; status: PlanStatusStep },
    vb: { findings: PlanFinding[] | null; status: PlanStatusStep },
  ): Promise<PlanComparison> {
    const c = comparePlans(a, b, va.findings ?? [], vb.findings ?? [], {
      before: va.status,
      after: vb.status,
    });
    return PlanVersionsService.withParts(c, a, b, await this.flags.isOn('part_model'));
  }

  private get db() {
    return this.handle.db;
  }

  /** BF-140 / DS-059: the plan through `planAccess` with the route's need (404 otherwise). */
  private async plan(
    runner: Runner,
    me: string,
    id: string,
    need: PlanNeed,
    lock = false,
  ): Promise<HeadRow> {
    return (await planAccess(runner, me, id, need, lock)).plan;
  }

  private summary(r: VersionRow, me: string): PlanVersionSummary {
    return {
      version: r.version,
      kind: r.kind,
      note: r.note,
      status: r.status,
      errors: r.errors,
      warnings: r.warnings,
      author: {
        id: r.created_by,
        label:
          r.created_by === me
            ? 'You'
            : r.author_gone
              ? 'Former member'
              : (r.author_name?.trim().split(/\s+/)[0] ?? 'Another person'),
      },
      created_at: iso(r.created_at),
      restored_from: r.restored_from,
      label: r.label ?? null,
    };
  }

  private async stored(
    runner: Runner,
    planId: string,
    version: number,
  ): Promise<VersionRow & { scene: unknown; findings: PlanFinding[]; locks?: unknown }> {
    const rows = (await runner.execute(sql`
      SELECT v.version, v.kind, v.note, v.status, v.errors, v.warnings, v.created_by, v.created_at,
             v.restored_from, v.label, v.scene, v.findings, v.locks, u.name AS author_name,
             (u.deleted_at IS NOT NULL) AS author_gone
        FROM home_plan_versions v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.plan_id = ${planId} AND v.version = ${version}`)) as unknown as (VersionRow & {
      scene: unknown;
      findings: PlanFinding[];
    })[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  async list(
    actor: UserActor,
    planId: string,
    query: PlanVersionListQuery,
  ): Promise<PlanVersionList> {
    await this.plans.assertOn();
    await this.plan(this.db, actor.userId, planId, 'read');
    const limit = query.limit ?? 20;
    const before = query.cursor ? Number(query.cursor) : null;
    if (before !== null && (!Number.isInteger(before) || before < 1))
      throw new ApiError('INVALID_CURSOR');
    const rows = (await this.db.execute(sql`
      SELECT v.version, v.kind, v.note, v.status, v.errors, v.warnings, v.created_by, v.created_at,
             v.restored_from, v.label, u.name AS author_name, (u.deleted_at IS NOT NULL) AS author_gone
        FROM home_plan_versions v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.plan_id = ${planId}
         ${before !== null ? sql`AND v.version < ${before}` : sql``}
         ${query.kind ? sql`AND v.kind = ${query.kind}` : sql``}
         ${query.autosaves === 'false' ? sql`AND v.kind <> 'autosave'` : sql``}
       ORDER BY v.version DESC
       LIMIT ${limit + 1}`)) as unknown as VersionRow[];
    const page = rows.slice(0, limit);
    return {
      items: page.map((r) => this.summary(r, actor.userId)),
      next_cursor: rows.length > limit && page.length ? String(page.at(-1)!.version) : null,
    };
  }

  async get(
    actor: UserActor,
    planId: string,
    version: number,
  ): Promise<PlanVersionDetailWithLocks> {
    await this.plans.assertOn();
    // A viewer reads the current version only; any other version needs `history`.
    const head = await this.plan(this.db, actor.userId, planId, 'read');
    if (version !== head.current_version) await this.plan(this.db, actor.userId, planId, 'history');
    const row = await this.stored(this.db, planId, version);
    const scene = readStoredPlan(planId, row.scene);
    const findings = row.findings ?? [];
    return {
      ...this.summary(row, actor.userId),
      scene,
      findings,
      ladder: statusLadder(scene, findings, row.version),
      // W1.07: the locks in force when this version was written.
      locks: (typeof row.locks === 'string' ? JSON.parse(row.locks) : (row.locks ?? [])) as Lock[],
    };
  }

  async compare(actor: UserActor, planId: string, a: number, b: number): Promise<PlanComparison> {
    await this.plans.assertOn();
    await this.plan(this.db, actor.userId, planId, 'history');
    const va = await this.stored(this.db, planId, a);
    const vb = await this.stored(this.db, planId, b);
    return this.comparison(
      readStoredPlan(planId, va.scene),
      readStoredPlan(planId, vb.scene),
      va,
      vb,
    );
  }

  /**
   * W1.08: names the current saved state. A new version (`checkpoint`) copies the current scene
   * with the label; nothing older changes. Owner or editor; base_version must be current.
   */
  async checkpoint(
    actor: UserActor,
    planId: string,
    body: CreatePlanCheckpoint,
  ): Promise<PlanVersionSummary> {
    await this.plans.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    return this.db.transaction(async (tx) => {
      const head = await this.plan(tx, me, planId, 'write', true);
      if (head.project_archived) throw new ApiError('PROJECT_ARCHIVED');
      if (head.current_version !== body.base_version)
        throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: head.current_version });
      if (head.current_version >= limits.versions_per_plan)
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.versions_per_plan });
      const current = await this.stored(tx, planId, head.current_version);
      const scene = readStoredPlan(planId, current.scene);
      const next = head.current_version + 1;
      const ready = preparePlan(scene, next, scene.reviews);
      await insertVersionRow(tx, planId, next, ready, me, {
        kind: 'checkpoint',
        label: body.label,
      });
      await tx.execute(sql`UPDATE home_plans SET current_version = ${next} WHERE id = ${planId}`);
      return this.summary(await this.stored(tx, planId, next), me);
    });
  }

  /** W1.08: the named points of a plan, newest first (anyone with history). */
  async checkpoints(
    actor: UserActor,
    planId: string,
    query: PlanVersionListQuery,
  ): Promise<PlanVersionList> {
    await this.plans.assertOn();
    await this.plan(this.db, actor.userId, planId, 'history');
    const limit = query.limit ?? 20;
    const before = query.cursor ? Number(query.cursor) : null;
    if (before !== null && (!Number.isInteger(before) || before < 1))
      throw new ApiError('INVALID_CURSOR');
    const rows = (await this.db.execute(sql`
      SELECT v.version, v.kind, v.note, v.status, v.errors, v.warnings, v.created_by, v.created_at,
             v.restored_from, v.label, u.name AS author_name, (u.deleted_at IS NOT NULL) AS author_gone
        FROM home_plan_versions v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.plan_id = ${planId} AND v.label IS NOT NULL
         ${before !== null ? sql`AND v.version < ${before}` : sql``}
       ORDER BY v.version DESC
       LIMIT ${limit + 1}`)) as unknown as VersionRow[];
    const page = rows.slice(0, limit);
    return {
      items: page.map((r) => this.summary(r, actor.userId)),
      next_cursor: rows.length > limit && page.length ? String(page.at(-1)!.version) : null,
    };
  }

  /** Writes version `current + 1` from an old one; nothing is changed or deleted. */
  async restore(
    actor: UserActor,
    planId: string,
    version: number,
    body: RestorePlanVersion,
  ): Promise<PlanDetail> {
    await this.plans.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    await this.db.transaction(async (tx) => {
      const head = await this.plan(tx, me, planId, 'write', true);
      if (head.project_archived) throw new ApiError('PROJECT_ARCHIVED');
      if (head.current_version !== body.base_version)
        throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: head.current_version });
      if (head.current_version >= limits.versions_per_plan)
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.versions_per_plan });
      const source = await this.stored(tx, planId, version);
      const current = await this.stored(tx, planId, head.current_version);
      const kept = readStoredPlan(planId, current.scene).reviews;
      const next = head.current_version + 1;
      const ready = preparePlan(readStoredPlan(planId, source.scene), next, kept);
      // W1.07 (AC-03): a restore is refused when it would undo a kept lock.
      await assertLocksKept(tx, planId, readStoredPlan(planId, current.scene), ready.scene);
      await insertVersionRow(tx, planId, next, ready, me, {
        kind: 'restore',
        // W1.08 (AC-05): a checkpoint's restore names it.
        note:
          body.note ??
          (source.label
            ? `Restored from checkpoint ${source.label}`.slice(0, 200)
            : `Restored from version ${version}`),
        restoredFrom: version,
      });
      await tx.execute(sql`
        UPDATE home_plans SET current_version = ${next}, title = ${ready.scene.name} WHERE id = ${planId}`);
    });
    return this.plans.get(actor, planId);
  }

  /** A sibling plan in the same project from a chosen version ("<title> option B"). */
  async alternative(
    actor: UserActor,
    planId: string,
    body: CreateAlternative,
  ): Promise<PlanDetail> {
    await this.plans.assertOn();
    const me = actor.userId;
    const planLimits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    const projectLimits = await this.settings.get(
      SETTING.homeProjectLimits.key,
      SETTING.homeProjectLimits.schema,
    );
    const newId = await this.db.transaction(async (tx) => {
      const head = await this.plan(tx, me, planId, 'owner', true);
      if (head.project_archived) throw new ApiError('PROJECT_ARCHIVED');
      if (!head.project_id) throw new ApiError('NOT_FOUND');
      await tx.execute(sql`SELECT 1 FROM home_projects WHERE id = ${head.project_id} FOR UPDATE`);
      const [counts] = (await tx.execute(sql`
        SELECT (SELECT count(*)::int FROM home_plans WHERE project_id = ${head.project_id} AND deleted_at IS NULL) AS in_project,
               (SELECT count(*)::int FROM home_plans WHERE owner_user_id = ${me} AND deleted_at IS NULL) AS mine,
               (SELECT count(*)::int FROM home_plans WHERE based_on_plan_id = ${planId}) AS siblings`)) as unknown as {
        in_project: number;
        mine: number;
        siblings: number;
      }[];
      if (Number(counts?.in_project ?? 0) >= projectLimits.plans_per_project)
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: projectLimits.plans_per_project });
      if (Number(counts?.mine ?? 0) >= planLimits.plans_per_user)
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: planLimits.plans_per_user });
      const source = await this.stored(tx, planId, body.from_version);
      const letter = LETTERS[Math.min(Number(counts?.siblings ?? 0), LETTERS.length - 1)]!;
      const title = (body.title ?? `${head.title} option ${letter}`).slice(0, 80);
      const ready = preparePlan({ ...readStoredPlan(planId, source.scene), name: title }, 1, []);
      const [row] = (await tx.execute(sql`
        INSERT INTO home_plans (owner_user_id, project_id, title, current_version, based_on_plan_id, based_on_version)
        VALUES (${me}, ${head.project_id}, ${ready.scene.name}, 1, ${planId}, ${body.from_version})
        RETURNING id`)) as unknown as { id: string }[];
      await insertVersionRow(tx, row!.id, 1, ready, me, { kind: 'alternative' });
      return row!.id;
    });
    return this.plans.get(actor, newId);
  }

  /** Current versions of two plans of the same project. */
  async comparePair(actor: UserActor, left: string, right: string): Promise<PlanComparison> {
    await this.plans.assertOn();
    const l = await this.plan(this.db, actor.userId, left, 'owner');
    const r = await this.plan(this.db, actor.userId, right, 'owner');
    if (!l.project_id || l.project_id !== r.project_id)
      throw new ApiError('VALIDATION_FAILED', { reason: 'different_projects' });
    const vl = await this.stored(this.db, left, l.current_version);
    const vr = await this.stored(this.db, right, r.current_version);
    return this.comparison(readStoredPlan(left, vl.scene), readStoredPlan(right, vr.scene), vl, vr);
  }
}
