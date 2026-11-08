import { Inject, Injectable } from '@nestjs/common';
import {
  type CreatePlan,
  type GeneratePlanResult,
  type PlanBrief,
  type PlanGeneratorEngine,
  type PlanSite,
  type PlanDetail,
  type PlanFinding,
  type PlanBoq,
  type PlanBoqQuery,
  type PlanList,
  PlanScene,
  PlanSceneAny,
  type PlanStatus,
  type PlanStatusStep,
  type SavePlan,
} from '@tatva/contracts';
import {
  boqCsv,
  currentStatus,
  generatePlans,
  generatePlansOnSite,
  generatePlansMultiFloor,
  generatePlansV2,
  isMultiFloorBrief,
  singleFloorBrief,
  type LadderStep,
  normalisePlanProvenance,
  planBoq,
  statusLadder,
  upgradePlan,
  validatePlan,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

interface PlanRow {
  id: string;
  title: string;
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
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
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

  /** The trust step: what is stored is the server's reading of the plan. */
  static prepare(
    scene: PlanSceneAny,
    version: number,
    keptReviews: PlanScene['reviews'],
  ): { scene: PlanScene; findings: PlanFinding[]; ladder: LadderStep[]; status: PlanStatusStep } {
    const withReviews = { ...upgradePlan(scene), reviews: keptReviews };
    const clean = normalisePlanProvenance(withReviews, version);
    const parsed = PlanScene.parse(clean);
    const findings = validatePlan(parsed);
    const ladder = statusLadder(parsed, findings, version);
    return { scene: parsed, findings, ladder, status: currentStatus(ladder) };
  }

  private async owned(runner: Runner, me: string, id: string, lock = false): Promise<PlanRow> {
    const rows = (await runner.execute(sql`
      SELECT p.id, p.title, p.current_version, p.updated_at,
             v.scene, v.findings, v.errors, v.warnings, v.status
        FROM home_plans p
        LEFT JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.id = ${id} AND p.owner_user_id = ${me} AND p.deleted_at IS NULL
       ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as PlanRow[];
    const row = rows[0];
    if (!row || row.current_version < 1) throw new ApiError('NOT_FOUND');
    return row;
  }

  /**
   * A stored scene of either version, upgraded to `plan-2`. A row that parses as neither is a
   * server fault (500); the error names the plan only, never the scene's content.
   */
  static readStored(planId: string, stored: unknown): PlanScene {
    const parsed = PlanSceneAny.safeParse(stored);
    if (!parsed.success) throw new Error(`Stored plan ${planId} does not parse as a plan scene`);
    return upgradePlan(parsed.data);
  }

  private toDetail(row: PlanRow): PlanDetail {
    const scene = PlansService.readStored(row.id, row.scene);
    const findings = row.findings ?? [];
    const ladder = statusLadder(scene, findings, row.current_version);
    return {
      id: row.id,
      title: row.title,
      current_version: row.current_version,
      status: row.status ?? currentStatus(ladder),
      errors: row.errors ?? 0,
      warnings: row.warnings ?? 0,
      updated_at: iso(row.updated_at),
      scene,
      findings,
      ladder,
    };
  }

  async list(actor: UserActor): Promise<PlanList> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.title, p.current_version, p.updated_at, v.errors, v.warnings, v.status
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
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
      })),
    };
  }

  async get(actor: UserActor, id: string): Promise<PlanDetail> {
    await this.assertOn();
    return this.toDetail(await this.owned(this.db, actor.userId, id));
  }

  /**
   * DS-056: the bill of quantities of a stored version (the current one, or `?version=n`), worked
   * out here from the stored scene; nothing a client computed is used, and nothing is stored.
   * Quantities only, no rates (D-AID-09). `generated_at` is the version's save time, so the same
   * version always gives the same JSON and CSV bytes. Owner predicate as every plan read: another
   * member's plan, a deleted plan or a missing version is 404.
   * TODO(DS-059): widen the predicate to shared roles when plan sharing lands.
   */
  async boq(
    actor: UserActor,
    id: string,
    query: PlanBoqQuery,
  ): Promise<{ boq: PlanBoq; filename: string }> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.title, v.version, v.scene, v.created_at
        FROM home_plans p
        JOIN home_plan_versions v
          ON v.plan_id = p.id AND v.version = COALESCE(${query.version ?? null}::int, p.current_version)
       WHERE p.id = ${id} AND p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL`)) as unknown as {
      id: string;
      title: string;
      version: number;
      scene: unknown;
      created_at: string | Date;
    }[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    const scene = PlansService.readStored(row.id, row.scene);
    const boq = planBoq(scene, {
      generated_at: iso(row.created_at),
      plan_id: row.id,
      version: row.version,
      ...(query.units ? { units: query.units } : {}),
    });
    return { boq, filename: PlansService.boqFilename(row.title, row.version) };
  }

  /** DS-056: the CSV text of `boq` (UTF-8, RFC 4180, formula cells written as text). */
  async boqCsv(
    actor: UserActor,
    id: string,
    query: PlanBoqQuery,
  ): Promise<{ csv: string; filename: string }> {
    const { boq, filename } = await this.boq(actor, id, query);
    return { csv: boqCsv(boq), filename };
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
      const ready = PlansService.prepare(body.scene, 1, []);
      const [row] = (await tx.execute(sql`
        INSERT INTO home_plans (owner_user_id, title, current_version)
        VALUES (${me}, ${ready.scene.name}, 1) RETURNING id`)) as unknown as { id: string }[];
      await this.insertVersion(tx, row!.id, 1, ready, me);
      return this.toDetail(await this.owned(tx, me, row!.id));
    });
  }

  private async insertVersion(
    tx: Runner,
    id: string,
    version: number,
    ready: ReturnType<typeof PlansService.prepare>,
    me: string,
  ): Promise<void> {
    const errors = ready.findings.filter((f) => f.severity === 'error').length;
    const warnings = ready.findings.filter((f) => f.severity === 'warning').length;
    await tx.execute(sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      VALUES (${id}, ${version}, ${JSON.stringify(ready.scene)}::jsonb, ${JSON.stringify(ready.findings)}::jsonb,
              ${errors}, ${warnings}, ${ready.status}, ${me})`);
  }

  /** 409 DESIGN_VERSION_CONFLICT unless `base_version` is current (two tabs editing at once). */
  async save(actor: UserActor, id: string, body: SavePlan): Promise<PlanDetail> {
    await this.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.planLimits.key, SETTING.planLimits.schema);
    return this.db.transaction(async (tx) => {
      const row = await this.owned(tx, me, id, true);
      if (row.current_version !== body.base_version) {
        throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: row.current_version });
      }
      if (row.current_version >= limits.versions_per_plan) {
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.versions_per_plan });
      }
      const version = row.current_version + 1;
      // Reviews are the server's: carried from the stored plan, never from the client.
      const stored = PlansService.readStored(row.id, row.scene);
      const ready = PlansService.prepare(body.scene, version, stored.reviews);
      await this.insertVersion(tx, id, version, ready, me);
      await tx.execute(sql`
        UPDATE home_plans SET current_version = ${version}, title = ${ready.scene.name} WHERE id = ${id}`);
      return this.toDetail(await this.owned(tx, me, id));
    });
  }

  async remove(actor: UserActor, id: string): Promise<void> {
    await this.assertOn();
    await this.owned(this.db, actor.userId, id);
    await this.db.execute(sql`
      UPDATE home_plans SET deleted_at = now()
       WHERE id = ${id} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`);
  }

  /** Deterministic generation (no AI provider, nothing stored): up to three variants or a refusal.
   * DS-018: with a site the brief is checked against the buildable area the server works out
   * (nothing the client computed is trusted) and plans are placed inside it.
   * DS-019: `engine` picks v1 or v2; absent, the setting `features.plan_generator_v2` decides (off:
   * v1, unchanged output). v2's scores and reasons are worked out here, never taken from a client,
   * and it stops at `GENERATE_TIME_LIMIT_MS` with a refusal rather than hanging.
   * DS-021: two or three floors go to the multi-floor path; single-floor routing is unchanged. */
  async generate(
    brief: PlanBrief,
    site?: PlanSite,
    engine?: PlanGeneratorEngine,
  ): Promise<GeneratePlanResult> {
    await this.assertOn();
    // DS-021: a brief with one floor in `floors` is read as its single-floor brief (a brief
    // without `floors` is passed through unchanged). Two or three floors always go to generator
    // v2's multi-floor path, whatever `engine` or the setting says: v1 cannot lay out floors
    // (D-DS-179).
    const one = singleFloorBrief(brief);
    if (isMultiFloorBrief(one)) return this.generateFloors(one, site);
    brief = one;
    const use =
      engine ??
      ((await this.settings.get(SETTING.planGeneratorV2.key, SETTING.planGeneratorV2.schema))
        .enabled
        ? 'v2'
        : 'v1');
    if (use === 'v2') {
      const t0 = performance.now();
      const res = generatePlansV2({ brief, site: site ?? null }, undefined, {
        overTime: () => performance.now() - t0 > GENERATE_TIME_LIMIT_MS,
      });
      if (!res.ok)
        return {
          variants: [],
          refused: `${res.reason} ${res.suggestion}`,
          ...(res.problems.length ? { problems: res.problems } : {}),
        };
      return {
        variants: res.variants.map((v) => ({
          key: v.key,
          title: v.title,
          scene: v.scene,
          findings: validatePlan(v.scene),
          engine: 'v2' as const,
          score: v.score,
          components: v.components,
          reasons: v.reasons,
          vastu: v.vastu,
        })),
        refused: null,
        ...(res.problems.length ? { problems: res.problems } : {}),
      };
    }
    const res = site ? generatePlansOnSite(brief, site) : generatePlans(brief);
    if (!res.ok) return { variants: [], refused: `${res.reason} ${res.suggestion}` };
    return {
      variants: res.variants.map((v) => ({
        key: v.key,
        title: v.title,
        scene: v.scene,
        findings: validatePlan(v.scene),
      })),
      refused: null,
    };
  }
  /** DS-021: homes on two or three floors (generator v2, no AI). The server works out the
   * stair, every check and every score; nothing a client sent is trusted, and nothing is stored. */
  private generateFloors(brief: PlanBrief, site?: PlanSite): GeneratePlanResult {
    const t0 = performance.now();
    const res = generatePlansMultiFloor({ brief, site: site ?? null }, undefined, {
      overTime: () => performance.now() - t0 > GENERATE_TIME_LIMIT_MS,
    });
    const problems = res.problems.slice(0, 3).map((p) => p.slice(0, 300));
    if (!res.ok)
      return {
        variants: [],
        refused: `${res.reason} ${res.suggestion}`,
        ...(problems.length ? { problems } : {}),
      };
    return {
      variants: res.variants.map((v) => ({
        key: v.key,
        title: v.title,
        scene: v.scene,
        findings: validatePlan(v.scene),
        engine: 'v2' as const,
        score: v.score,
        components: v.components as GeneratePlanResult['variants'][number]['components'],
        reasons: v.reasons,
        vastu: v.vastu,
      })),
      refused: null,
      ...(problems.length ? { problems } : {}),
    };
  }
}
