import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type CreatePlan,
  type GeneratePlanResult,
  type PlanBrief,
  type PlanGeneratorEngine,
  type PlanSite,
  type PlanDetail,
  type PlanFinding,
  type FinishSchedule,
  type FinishScheduleQuery,
  type PlanBoq,
  type PlanBoqQuery,
  type PlanMaterialBoq,
  type PlanReportQuery,
  type PlanReview,
  type PlanValidationReport,
  type PlanList,
  type PlanStatus,
  type PlanStatusStep,
  type PlanRole,
  type SavePlan,
  type PutSpatialCapture,
  SpatialCaptureState,
  type SpatialCaptureRecord,
  type SpatialIndex,
  SPATIAL_DEFAULT_WEIGHTS,
} from '@tatva/contracts';
import {
  assembleSpatialIndex,
  boqCsv,
  buildValidationReport,
  finishesFromCatalogue,
  finishSchedule,
  materialBoq,
  materialBoqCsv,
  type FinishInfo,
  catalogueVariantRefs,
  upgradePlan,
  carryPartSpecs,
  type VerifiedSize,
  currentStatus,
  generateHome,
  isMultiFloorBrief,
  singleFloorBrief,
  planBoq,
  statusLadder,
  validatePlan,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planEngineDefault } from './plan-engine-default';
import { assertLocksKept, insertVersionRow, preparePlan, readStoredPlan } from './plan-store';
import { HomeProjectsService } from '../home-projects/home-projects.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import { planAccess, type PlanNeed } from './plan-access';
import { reviewEntriesFor } from '../plan-reviews/review-entries';

interface PlanRow {
  id: string;
  title: string;
  project_id?: string | null;
  project_archived?: boolean | null;
  current_version: number;
  updated_at: string | Date;
  scene: unknown;
  findings: PlanFinding[] | null;
  errors: number | null;
  warnings: number | null;
  status: PlanStatusStep | null;
}

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/**
 * Plan Studio storage (PS1.6, D-PS-15). The server is the authority on what a saved plan says:
 * on every write it drops review entries a client sent (reviews are made by a named person
 * through a future review flow, never typed into a plan), recomputes every length's provenance
 * (a client claim of "site verified" without a review becomes "sensor"), and stores its own
 * findings and status ladder from `@tatva/design`. Every query carries the owner predicate:
 * another member's plan is 404. `features.plan_studio` off answers 404 except on status.
 * AI never writes here: generation is the deterministic engine, and nothing sets the last three
 * ladder steps (house rule: AI never touches approvals).
 *
 * DS-006 (D-DS-020, D-DS-021): clients may send `plan-1` or `plan-2`; the server upgrades to
 * `plan-2` before anything else and stores only `plan-2`. Stored versions are append-only and are
 * never rewritten: a `plan-1` row stays as it is and is upgraded each time it is read.
 */
/** DS-019 (proposal, D-DS-162): the longest generator v2 may run for one request. */
export const GENERATE_TIME_LIMIT_MS = 5_000;

@Injectable()
export class PlansService {
  private readonly log = new Logger(PlansService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    @Inject(ENV) private readonly env: Env,
    private readonly projects: HomeProjectsService,
    private readonly catalogue: CatalogueService,
    private readonly flags: FeatureFlagsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async status(): Promise<PlanStatus> {
    const flag = await this.settings.get(SETTING.planFeatures.key, SETTING.planFeatures.schema);
    return { enabled: flag.enabled };
  }

  /** 404 unless `features.plan_studio` is on (every plan route but status; DS-042 uses it too). */
  async assertOn(): Promise<void> {
    if (!(await this.status()).enabled) throw new ApiError('NOT_FOUND');
  }

  /** The trust step: what is stored is the server's reading of the plan (`plan-store.ts`). */
  static prepare = preparePlan;

  /**
   * DS-035 task 6 (BF-092): the catalogue variants a client's scene names with a maker's size,
   * as the catalogue confirms them today (read whatever the catalogue switch says, so a size is
   * never trusted because the switch is off).
   */
  private async verified(scene: CreatePlan['scene']): Promise<Map<string, VerifiedSize>> {
    const refs = catalogueVariantRefs(upgradePlan(scene));
    const rows = await this.catalogue.verifiedVariants(refs);
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** BF-140 / DS-059: every plan read goes through `planAccess` (owner or member with the role). */
  access(runner: Runner, me: string, id: string, need: PlanNeed, lock = false) {
    return planAccess(runner, me, id, need, lock);
  }

  /** A stored scene of either version, upgraded to `plan-2` (`plan-store.ts`). */
  static readStored = readStoredPlan;

  /**
   * BF-141: with `live` (the review entries from `reviewEntriesFor`), the ladder and the status are
   * worked out again from the stored review, site visit and approval records, so a review submitted
   * after the save shows at once. Without it, the entries stored with the version are used.
   */
  toDetail(row: PlanRow, role: PlanRole = 'owner', live?: PlanReview[]): PlanDetail {
    const stored = PlansService.readStored(row.id, row.scene);
    const scene = live ? { ...stored, reviews: live } : stored;
    const findings = row.findings ?? [];
    const ladder = statusLadder(scene, findings, row.current_version);
    return {
      id: row.id,
      title: row.title,
      current_version: row.current_version,
      status: live ? currentStatus(ladder) : (row.status ?? currentStatus(ladder)),
      errors: row.errors ?? 0,
      warnings: row.warnings ?? 0,
      updated_at: iso(row.updated_at),
      project_id: row.project_id ?? null,
      scene,
      findings,
      ladder,
      my_role: role,
    };
  }

  async list(actor: UserActor, projectId?: string): Promise<PlanList> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.title, p.current_version, p.updated_at, p.project_id, v.errors, v.warnings, v.status
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
         ${projectId ? sql`AND p.project_id = ${projectId}` : sql``}
       ORDER BY p.updated_at DESC, p.id DESC
       LIMIT 100`)) as unknown as PlanRow[];
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        current_version: r.current_version,
        status: r.status ?? 'user_edited',
        errors: r.errors ?? 0,
        warnings: r.warnings ?? 0,
        updated_at: iso(r.updated_at),
        project_id: r.project_id ?? null,
      })),
    };
  }

  async get(actor: UserActor, id: string, need: PlanNeed = 'read'): Promise<PlanDetail> {
    await this.assertOn();
    const { plan, role } = await this.access(this.db, actor.userId, id, need);
    return this.toDetail(plan, role, await this.liveReviews(this.db, plan));
  }

  /** BF-141: the review entries of a plan's current version (see `toDetail`). */
  liveReviews(runner: Runner, plan: { id: string; current_version: number; scene: unknown }) {
    return reviewEntriesFor(
      runner,
      plan.id,
      plan.current_version,
      PlansService.readStored(plan.id, plan.scene),
    );
  }

  /**
   * DS-053 item 15 (BF-141): the validation report of the current version, or `?version=n` (which
   * needs `history`, as the version list). Recomputed with the current rules from the stored
   * scene, with the stored status beside it so a difference is visible. Any role that reads the
   * plan reads its report (DS-059). Nothing is stored.
   */
  async report(
    actor: UserActor,
    id: string,
    query: PlanReportQuery,
  ): Promise<PlanValidationReport> {
    await this.assertOn();
    const { plan } = await this.access(this.db, actor.userId, id, 'read');
    if (query.version !== undefined && query.version !== plan.current_version)
      await this.access(this.db, actor.userId, id, 'history');
    const rows = (await this.db.execute(sql`
      SELECT v.version, v.scene, v.status FROM home_plan_versions v
       WHERE v.plan_id = ${id} AND v.version = ${query.version ?? plan.current_version}`)) as unknown as {
      version: number;
      scene: unknown;
      status: PlanStatusStep;
    }[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    const stored = PlansService.readStored(id, row.scene);
    const scene = { ...stored, reviews: await reviewEntriesFor(this.db, id, row.version, stored) };
    const findings = validatePlan(scene, undefined, { extended: true });
    return buildValidationReport(scene, findings, statusLadder(scene, findings, row.version), {
      plan_id: id,
      version: row.version,
      title: plan.title,
      generated_at: iso(new Date()),
      stored_status: row.status,
    });
  }

  /**
   * DS-056: the bill of quantities of a stored version (the current one, or `?version=n`), worked
   * out here from the stored scene; nothing a client computed is used, and nothing is stored.
   * Quantities only, no rates (D-AID-09). `generated_at` is the version's save time, so the same
   * version always gives the same JSON and CSV bytes. Owner predicate as every plan read: another
   * member's plan, a deleted plan or a missing version is 404.
   * BF-140 / DS-059: any role reads the current version's quantities; `?version=n` of another
   * version needs `history` (not a viewer), through `planAccess`.
   */
  async boq(
    actor: UserActor,
    id: string,
    query: PlanBoqQuery,
  ): Promise<{ boq: PlanBoq; filename: string }> {
    const out = await this.boqGrouped(actor, id, { ...query, group: 'room' });
    return { boq: out.boq as PlanBoq, filename: out.filename };
  }

  /** Scenario 2 W2.08: `GET /plans/:id/boq?group=`, by room (the default) or by material. */
  async boqGrouped(
    actor: UserActor,
    id: string,
    query: PlanBoqQuery,
  ): Promise<{ boq: PlanBoq | PlanMaterialBoq; filename: string }> {
    await this.assertOn();
    const { plan } = await this.access(this.db, actor.userId, id, 'read');
    if (query.version !== undefined && query.version !== plan.current_version)
      await this.access(this.db, actor.userId, id, 'history');
    const row = await this.storedVersion(id, query.version ?? null);
    const scene = PlansService.readStored(row.id, row.scene);
    const opts = {
      generated_at: iso(row.created_at),
      plan_id: row.id,
      version: row.version,
      ...(query.units ? { units: query.units } : {}),
    };
    // Scenario 2 W2.08: by material, the same surfaces grouped by finish (labels from the W0.06
    // catalogue finishes, the code list as fallback).
    const boq =
      query.group === 'material'
        ? materialBoq(scene, { ...opts, finishes: await this.finishList() })
        : planBoq(scene, opts);
    return { boq, filename: PlansService.boqFilename(row.title, row.version) };
  }

  /** DS-056: the CSV text of `boq` (UTF-8, RFC 4180, formula cells written as text). */
  async boqCsv(
    actor: UserActor,
    id: string,
    query: PlanBoqQuery,
  ): Promise<{ csv: string; filename: string }> {
    const { boq, filename } = await this.boqGrouped(actor, id, query);
    return {
      csv: boq.schema === 'boq-material-1' ? materialBoqCsv(boq) : boqCsv(boq),
      filename:
        boq.schema === 'boq-material-1'
          ? filename.replace(/-boq\.csv$/, '-boq-by-material.csv')
          : filename,
    };
  }

  /**
   * Scenario 2 W2.08: the finish schedule of a stored version, every surface of every closed room
   * with its finish, surface reference and area, worked out from the stored scene (nothing stored).
   * The current version needs `read`, another version `history`, as the BOQ. A signed-in member
   * with no access to an existing plan gets 403 (AC-07); a missing plan or version 404.
   */
  async finishSchedule(
    actor: UserActor,
    id: string,
    version: number,
    query: FinishScheduleQuery,
  ): Promise<FinishSchedule> {
    await this.assertOn();
    let current: number;
    try {
      current = (await this.access(this.db, actor.userId, id, 'read')).plan.current_version;
      if (version !== current) await this.access(this.db, actor.userId, id, 'history');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOT_FOUND') {
        const exists = (await this.db.execute(
          sql`SELECT 1 FROM home_plans WHERE id = ${id} AND deleted_at IS NULL`,
        )) as unknown as unknown[];
        if (exists.length) throw new ApiError('FORBIDDEN');
      }
      throw err;
    }
    const row = await this.storedVersion(id, version);
    return finishSchedule(PlansService.readStored(row.id, row.scene), {
      generated_at: iso(row.created_at),
      plan_id: row.id,
      version: row.version,
      finishes: await this.finishList(),
      ...(query.units ? { units: query.units } : {}),
    });
  }

  private async storedVersion(id: string, version: number | null) {
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.title, v.version, v.scene, v.created_at
        FROM home_plans p
        JOIN home_plan_versions v
          ON v.plan_id = p.id AND v.version = COALESCE(${version}::int, p.current_version)
       WHERE p.id = ${id} AND p.deleted_at IS NULL`)) as unknown as {
      id: string;
      title: string;
      version: number;
      scene: unknown;
      created_at: string | Date;
    }[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  /** Scenario 2 W0.06 (AS-3): the finish source is `catalogue_finishes` by slug. */
  private async finishList(): Promise<readonly FinishInfo[]> {
    const rows = (await this.db.execute(sql`
      SELECT slug, label, family, tone, swatch_hex, surfaces, verification
        FROM catalogue_finishes ORDER BY slug LIMIT 500`)) as unknown as Parameters<
      typeof finishesFromCatalogue
    >[0];
    return finishesFromCatalogue(rows);
  }

  /**
   * SI-002: the read-only Spatial Intelligence index for a plan, behind `features.spatial_index`
   * (404 when off). Everything is derived here from the stored scene; nothing a client sent is used,
   * and nothing is stored. The index is uncalibrated and never presented as a professional
   * assessment (the assembler sets `assessmentWordingAllowed` false). The city comes from the plan's
   * home project requirements (for the solar estimate); the pillar weights come from settings
   * (`spatial.weights`, D-SI-04), defaulting to the Report 4 weights.
   */
  async spatialIndex(actor: UserActor, id: string): Promise<SpatialIndex> {
    await this.flags.assertOn('spatial_index', () => new ApiError('NOT_FOUND'));
    const { plan } = await this.access(this.db, actor.userId, id, 'read');
    const rows = (await this.db.execute(sql`
      SELECT v.scene, hp.requirements ->> 'city' AS city
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
        LEFT JOIN home_projects hp ON hp.id = p.project_id
       WHERE p.id = ${plan.id} AND p.deleted_at IS NULL`)) as unknown as {
      scene: unknown;
      city: string | null;
    }[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    const scene = PlansService.readStored(plan.id, row.scene);
    const stored = await this.settings.getOptional(
      SETTING.spatialWeights.key,
      SETTING.spatialWeights.schema,
    );
    const weights = { ...SPATIAL_DEFAULT_WEIGHTS, ...(stored?.weights ?? {}) };
    return assembleSpatialIndex(scene, { city: row.city, weights });
  }

  /**
   * SI-003: the confirm-geometry record of the plan (an uploaded plan's four confirmations and its
   * stored upload), so they follow an account plan to every device. Anyone who may read the plan may
   * read it; `stored` is false (all unconfirmed) before anything is recorded. Gated by
   * `spatial_capture` (404 when off).
   */
  async getSpatialCapture(actor: UserActor, id: string): Promise<SpatialCaptureRecord> {
    await this.flags.assertOn('spatial_capture', () => new ApiError('NOT_FOUND'));
    const { plan } = await this.access(this.db, actor.userId, id, 'read');
    return this.readSpatialCapture(plan.id);
  }

  /**
   * SI-003: record the confirmations (and, optionally, the stored `plan_input` upload). Only someone
   * who may change the plan may record them; a file must be the caller's own live `plan_input` upload
   * (404 otherwise). The engine gate still decides whether the plan is scored.
   */
  async putSpatialCapture(
    actor: UserActor,
    id: string,
    body: PutSpatialCapture,
  ): Promise<SpatialCaptureRecord> {
    await this.flags.assertOn('spatial_capture', () => new ApiError('NOT_FOUND'));
    const { plan } = await this.access(this.db, actor.userId, id, 'write');
    if (body.file_id) {
      const owned = (await this.db.execute(sql`
        SELECT 1 AS ok FROM files
         WHERE id = ${body.file_id} AND owner_user_id = ${actor.userId}
           AND purpose::text = 'plan_input' AND deleted_at IS NULL`)) as unknown as {
        ok: number;
      }[];
      if (!owned[0]) throw new ApiError('NOT_FOUND');
    }
    const state = JSON.stringify(body.state);
    if (body.file_id === undefined) {
      await this.db.execute(sql`
        INSERT INTO spatial_captures (plan_id, state, updated_by_user_id)
        VALUES (${plan.id}, ${state}::jsonb, ${actor.userId})
        ON CONFLICT (plan_id) DO UPDATE
          SET state = EXCLUDED.state, updated_by_user_id = EXCLUDED.updated_by_user_id`);
    } else {
      await this.db.execute(sql`
        INSERT INTO spatial_captures (plan_id, state, file_id, updated_by_user_id)
        VALUES (${plan.id}, ${state}::jsonb, ${body.file_id}, ${actor.userId})
        ON CONFLICT (plan_id) DO UPDATE
          SET state = EXCLUDED.state, file_id = EXCLUDED.file_id,
              updated_by_user_id = EXCLUDED.updated_by_user_id`);
    }
    return this.readSpatialCapture(plan.id);
  }

  private async readSpatialCapture(planId: string): Promise<SpatialCaptureRecord> {
    const rows = (await this.db.execute(sql`
      SELECT state, file_id,
             to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM spatial_captures WHERE plan_id = ${planId}`)) as unknown as {
      state: unknown;
      file_id: string | null;
      updated_at: string;
    }[];
    const row = rows[0];
    const parsed = row ? SpatialCaptureState.safeParse(row.state) : null;
    return {
      plan_id: planId,
      stored: Boolean(row),
      state: parsed?.success
        ? parsed.data
        : {
            scaleSet: false,
            boundariesConfirmed: false,
            roomTypesConfirmed: false,
            entranceConfirmed: false,
          },
      file_id: row?.file_id ?? null,
      updated_at: row?.updated_at ?? null,
    };
  }

  /** `<safe-title>-v<version>-boq.csv`: only A-Z, a-z, 0-9, `-` and `_` from the title, at most
   * 60 characters, so no path character or quote can reach the header. */
  static boqFilename(title: string, version: number): string {
    const safe =
      title
        .replace(/\s+/g, '-')
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 60) || 'plan';
    return `${safe}-v${version}-boq.csv`;
  }

  async create(actor: UserActor, body: CreatePlan): Promise<PlanDetail> {
    await this.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM home_plans WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as {
        n: number;
      }[];
      if (Number(count?.n ?? 0) >= limits.plans_per_user) {
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.plans_per_user });
      }
      // AHS-P02.5: a part spec is made only by the part commands, never sent with a new plan.
      const scene = carryPartSpecs(null, upgradePlan(body.scene));
      const ready = PlansService.prepare(scene, 1, [], await this.verified(body.scene));
      // DS-009: a plan lives in a project; without one, a project named after the plan is made in
      // the same transaction (PS-1 clients and tests keep working).
      let projectId = body.project_id;
      if (projectId) await this.projects.assertCanAddPlan(tx, me, projectId);
      else projectId = await this.projects.insertProject(tx, me, { name: ready.scene.name });
      const [row] = (await tx.execute(sql`
        INSERT INTO home_plans (owner_user_id, project_id, title, current_version)
        VALUES (${me}, ${projectId}, ${ready.scene.name}, 1) RETURNING id`)) as unknown as {
        id: string;
      }[];
      await PlansService.insertVersionRow(tx, row!.id, 1, ready, me);
      return this.toDetail((await this.access(tx, me, row!.id, 'owner')).plan);
    });
  }

  static insertVersionRow = insertVersionRow;

  /** 409 DESIGN_VERSION_CONFLICT unless `base_version` is current (two tabs editing at once). */
  /** Saves a new version of the plan (the editor's save, and the server's own saves). */
  async save(actor: UserActor, id: string, body: SavePlan): Promise<PlanDetail> {
    await this.assertOn();
    return this.db.transaction((tx) => this.saveIn(tx, actor, id, body));
  }

  /**
   * The save inside a caller's transaction (the part commands keep their idempotency key in the
   * same one). `opts.partSpecs: 'as_given'` is for the part commands service only, which made the
   * specs itself; every other save carries the stored part specs (AHS-P02.5, `carryPartSpecs`).
   * The caller has checked the plan studio switch.
   */
  async saveIn(
    tx: Runner,
    actor: UserActor,
    id: string,
    body: SavePlan,
    opts: { partSpecs?: 'as_given' } = {},
  ): Promise<PlanDetail> {
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    const { plan: row, role } = await this.access(tx, me, id, 'write', true);
    if (row.project_archived) throw new ApiError('PROJECT_ARCHIVED');
    if (row.current_version !== body.base_version) {
      throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: row.current_version });
    }
    if (row.current_version >= limits.versions_per_plan) {
      throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.versions_per_plan });
    }
    const version = row.current_version + 1;
    // Reviews are the server's: carried from the stored plan, never from the client.
    const stored = PlansService.readStored(row.id, row.scene);
    const scene =
      opts.partSpecs === 'as_given' ? body.scene : carryPartSpecs(stored, upgradePlan(body.scene));
    const ready = PlansService.prepare(
      scene,
      version,
      stored.reviews,
      await this.verified(body.scene),
    );
    // W1.07 (AC-02): the plan's kept locks hold for every client, checked on the stored scene.
    await assertLocksKept(tx, id, stored, ready.scene);
    await PlansService.insertVersionRow(tx, id, version, ready, me, {
      kind: body.kind ?? 'save',
      note: body.note ?? null,
    });
    // DS-059 item 1 (proposal): an editor cannot rename; the title follows the scene for the owner only.
    await tx.execute(sql`
      UPDATE home_plans SET current_version = ${version},
             title = ${role === 'owner' ? ready.scene.name : row.title} WHERE id = ${id}`);
    const next = await this.access(tx, me, id, 'write');
    return this.toDetail(next.plan, next.role);
  }

  /** Owner only. BF-140 / DS-059 item 13: deleting a plan revokes every share and membership. */
  async remove(actor: UserActor, id: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      const { plan: row } = await this.access(tx, actor.userId, id, 'owner', true);
      if (row.project_archived) throw new ApiError('PROJECT_ARCHIVED');
      await tx.execute(sql`
        UPDATE home_plans SET deleted_at = now()
         WHERE id = ${id} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`);
      await tx.execute(sql`
        UPDATE plan_shares SET revoked_at = now() WHERE plan_id = ${id} AND revoked_at IS NULL`);
      await tx.execute(sql`
        UPDATE plan_members SET status = 'removed', removed_at = now()
         WHERE plan_id = ${id} AND status IN ('invited', 'active')`);
    });
  }

  /** Deterministic generation (no AI provider, nothing stored): up to three variants or a refusal.
   * DS-018: with a site the brief is checked against the buildable area the server works out
   * (nothing the client computed is trusted) and plans are placed inside it.
   * DS-019: `engine` picks v1 or v2; absent, the setting `features.plan_generator_v2` decides (off:
   * v1 on staging and production, v2 on local and test servers, BF-046 `planEngineDefault`).
   * v2's scores and reasons are worked out here, never taken from a client, and it stops at
   * `GENERATE_TIME_LIMIT_MS` with a refusal rather than hanging.
   * DS-021: two or three floors go to the multi-floor path, whatever `engine` says.
   * BF-043: every path runs through `generateHome`, which removes any layout with a hard finding,
   * stamps each scene with the generator that made it (`origin.generator`, set here, never taken
   * from a client) and answers a refusal with a structured `cannot_fit`. */
  async generate(
    brief: PlanBrief,
    site?: PlanSite,
    engine?: PlanGeneratorEngine,
  ): Promise<GeneratePlanResult> {
    await this.assertOn();
    const one = singleFloorBrief(brief);
    const use: PlanGeneratorEngine = isMultiFloorBrief(one)
      ? 'v2'
      : (engine ??
        planEngineDefault(
          (await this.settings.get(SETTING.planGeneratorV2.key, SETTING.planGeneratorV2.schema))
            .enabled,
          this.env.APP_ENV,
        ));
    const t0 = performance.now();
    const res = generateHome(one, site ?? null, {
      engine: use,
      overTime: () => performance.now() - t0 > GENERATE_TIME_LIMIT_MS,
      // Logged without the brief (`09` section 4): the message names the engine and rule ids only.
      onBug: (message) => this.log.error(message),
    });
    if (!res.ok) {
      if (!('cannot_fit' in res))
        return {
          variants: [],
          refused: `${res.reason ?? 'Some details are missing.'} ${res.suggestion ?? ''}`.trim(),
        };
      const problems = res.problems.slice(0, 3).map((p) => p.slice(0, 300));
      return {
        variants: [],
        refused: `${res.reason} ${res.suggestion}`.trim(),
        ...(problems.length ? { problems } : {}),
        cannot_fit: res.cannot_fit,
      };
    }
    const problems = res.problems.slice(0, 3).map((p) => p.slice(0, 300));
    return {
      variants: res.options.map((o) => ({
        key: o.key,
        title: o.title,
        scene: o.scene,
        findings: validatePlan(o.scene),
        ...(o.score !== null
          ? {
              engine: 'v2' as const,
              score: o.score,
              components: o.components as GeneratePlanResult['variants'][number]['components'],
              reasons: o.reasons,
              vastu: o.vastu,
            }
          : {}),
        // BF-192: the option's Vastu sentence and conflicts (optional, additive).
        ...(o.vastu_summary ? { vastu_summary: o.vastu_summary } : {}),
        ...(o.vastu_conflicts?.length ? { vastu_conflicts: o.vastu_conflicts } : {}),
      })),
      refused: null,
      ...(problems.length ? { problems } : {}),
    };
  }
}
