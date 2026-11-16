import { Inject, Injectable } from '@nestjs/common';
import {
  type CreateAlternative,
  type PlanComparison,
  type PlanDetail,
  type PlanFinding,
  type PlanStatusStep,
  type PlanVersionDetail,
  type PlanVersionKind,
  type PlanVersionList,
  type PlanVersionListQuery,
  type PlanVersionSummary,
  type RestorePlanVersion,
} from '@tatva/contracts';
import { comparePlans, statusLadder } from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { insertVersionRow, preparePlan, readStoredPlan } from './plan-store';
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
 * BF-081 running DS-011: version history, restore, alternatives and compare. Owner only; another
 * member's plan or version is 404. Versions are insert-only: there is no route or method here that
 * edits or deletes one. Restore re-runs `preparePlan` with the plan's current kept reviews, so a
 * restored version never carries review entries or provenance it did not earn.
 */
@Injectable()
export class PlanVersionsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly plans: PlansService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async head(runner: Runner, me: string, id: string, lock = false): Promise<HeadRow> {
    const rows = (await runner.execute(sql`
      SELECT p.id, p.title, p.current_version, p.project_id,
             (hp.archived_at IS NOT NULL) AS project_archived
        FROM home_plans p
        LEFT JOIN home_projects hp ON hp.id = p.project_id
       WHERE p.id = ${id} AND p.owner_user_id = ${me} AND p.deleted_at IS NULL
       ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as HeadRow[];
    const row = rows[0];
    if (!row || row.current_version < 1) throw new ApiError('NOT_FOUND');
    return row;
  }

  private summary(r: VersionRow, me: string): PlanVersionSummary {
    return {
      version: r.version,
      kind: r.kind,
      note: r.note,
      status: r.status,
      errors: r.errors,
      warnings: r.warnings,
      author: { id: r.created_by, label: r.created_by === me ? 'You' : 'Another person' },
      created_at: iso(r.created_at),
      restored_from: r.restored_from,
    };
  }

  private async stored(
    runner: Runner,
    planId: string,
    version: number,
  ): Promise<VersionRow & { scene: unknown; findings: PlanFinding[] }> {
    const rows = (await runner.execute(sql`
      SELECT version, kind, note, status, errors, warnings, created_by, created_at, restored_from,
             scene, findings
        FROM home_plan_versions WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as (VersionRow & {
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
    await this.head(this.db, actor.userId, planId);
    const limit = query.limit ?? 20;
    const before = query.cursor ? Number(query.cursor) : null;
    if (before !== null && (!Number.isInteger(before) || before < 1))
      throw new ApiError('INVALID_CURSOR');
    const rows = (await this.db.execute(sql`
      SELECT version, kind, note, status, errors, warnings, created_by, created_at, restored_from
        FROM home_plan_versions
       WHERE plan_id = ${planId}
         ${before !== null ? sql`AND version < ${before}` : sql``}
         ${query.kind ? sql`AND kind = ${query.kind}` : sql``}
         ${query.autosaves === 'false' ? sql`AND kind <> 'autosave'` : sql``}
       ORDER BY version DESC
       LIMIT ${limit + 1}`)) as unknown as VersionRow[];
    const page = rows.slice(0, limit);
    return {
      items: page.map((r) => this.summary(r, actor.userId)),
      next_cursor: rows.length > limit && page.length ? String(page.at(-1)!.version) : null,
    };
  }

  async get(actor: UserActor, planId: string, version: number): Promise<PlanVersionDetail> {
    await this.plans.assertOn();
    await this.head(this.db, actor.userId, planId);
    const row = await this.stored(this.db, planId, version);
    const scene = readStoredPlan(planId, row.scene);
    const findings = row.findings ?? [];
    return {
      ...this.summary(row, actor.userId),
      scene,
      findings,
      ladder: statusLadder(scene, findings, row.version),
    };
  }

  async compare(actor: UserActor, planId: string, a: number, b: number): Promise<PlanComparison> {
    await this.plans.assertOn();
    await this.head(this.db, actor.userId, planId);
    const va = await this.stored(this.db, planId, a);
    const vb = await this.stored(this.db, planId, b);
    return comparePlans(
      readStoredPlan(planId, va.scene),
      readStoredPlan(planId, vb.scene),
      va.findings ?? [],
      vb.findings ?? [],
      { before: va.status, after: vb.status },
    );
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
      const head = await this.head(tx, me, planId, true);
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
      await insertVersionRow(tx, planId, next, ready, me, {
        kind: 'restore',
        note: body.note ?? `Restored from version ${version}`,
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
      const head = await this.head(tx, me, planId, true);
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
    const l = await this.head(this.db, actor.userId, left);
    const r = await this.head(this.db, actor.userId, right);
    if (!l.project_id || l.project_id !== r.project_id)
      throw new ApiError('VALIDATION_FAILED', { reason: 'different_projects' });
    const vl = await this.stored(this.db, left, l.current_version);
    const vr = await this.stored(this.db, right, r.current_version);
    return comparePlans(
      readStoredPlan(left, vl.scene),
      readStoredPlan(right, vr.scene),
      vl.findings ?? [],
      vr.findings ?? [],
      { before: vl.status, after: vr.status },
    );
  }
}
