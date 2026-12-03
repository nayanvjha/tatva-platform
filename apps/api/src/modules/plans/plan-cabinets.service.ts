import { Inject, Injectable } from '@nestjs/common';
import type {
  CabinetsView,
  FillCabinetResult,
  FillCabinetRun,
  PlanCabinetRun,
  PlanScene,
  SaveCabinets,
} from '@tatva/contracts';
import {
  cabinetHardware,
  cabinetsView,
  checkCabinets,
  cutListCsv,
  fillRun,
  hardwareCsv,
  runKinds,
  runParts,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planAccess, roleCan } from './plan-access';
import { readStoredPlan } from './plan-store';
import { PlanVersionsService } from './plan-versions.service';
import { PlansService } from './plans.service';

/**
 * Scenario 2 W3.03: modular cabinets of a plan (`/plans/{id}/cabinets`). Runs live in the plan
 * scene; the schedule, parts, hardware, sheets and findings are computed from the stored version by
 * `@tatva/design` on every read, never stored. Read by any reader of the plan (an older version
 * needs history, as every version read); replaced by its owner or an editor through the plan store
 * save (a new plan version, locks and server checks kept; a viewer gets 403, a stranger 404; an old
 * base version 409 DESIGN_VERSION_CONFLICT, the plan-wide stale code). Behind `features.plan_modules`
 * (404 while off) and the plan studio switch.
 */
@Injectable()
export class PlanCabinetsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly versions: PlanVersionsService,
    private readonly flags: FeatureFlagsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on() {
    await this.plans.assertOn();
    await this.flags.assertOn('plan_modules', () => new ApiError('NOT_FOUND'));
  }

  /** The scene of the asked version (current by default) and its number, with read access. */
  private async scene(
    actor: UserActor,
    planId: string,
    version?: number,
  ): Promise<{ scene: PlanScene; version: number }> {
    if (version !== undefined) {
      const v = await this.versions.get(actor, planId, version);
      return { scene: v.scene, version: v.version };
    }
    const { plan } = await planAccess(this.db, actor.userId, planId, 'read');
    return { scene: readStoredPlan(planId, plan.scene), version: plan.current_version };
  }

  async get(actor: UserActor, planId: string, version?: number): Promise<CabinetsView> {
    await this.on();
    const s = await this.scene(actor, planId, version);
    return cabinetsView(planId, s.version, s.scene);
  }

  /** Every run's kinds must belong on its tier, and its level must exist (422 MODULES_INVALID). */
  private static assertValid(scene: PlanScene, runs: SaveCabinets['runs']): void {
    const levels = new Set(scene.levels.map((l) => l.id));
    for (const r of runs) {
      if (!levels.has(r.level_id))
        throw new ApiError('MODULES_INVALID', { run_id: r.id, field: 'level_id' });
      const bad = r.modules.find((m) => !runKinds(r).includes(m.kind));
      if (bad) throw new ApiError('MODULES_INVALID', { run_id: r.id, module_id: bad.id });
    }
  }

  async save(actor: UserActor, planId: string, body: SaveCabinets): Promise<CabinetsView> {
    await this.on();
    const { plan, role } = await planAccess(this.db, actor.userId, planId, 'read');
    if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
    if (plan.current_version !== body.base_version)
      throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: plan.current_version });
    const stored = readStoredPlan(planId, plan.scene);
    PlanCabinetsService.assertValid(stored, body.runs);
    // Through the plan store: the base version is checked again inside its transaction, the kept
    // locks hold, the scene is parsed and the server's findings are written with the new version.
    const saved = await this.plans.save(actor, planId, {
      base_version: body.base_version,
      scene: { ...stored, cabinet_runs: body.runs },
      note: 'Cabinets changed',
    });
    return this.get(actor, planId, saved.current_version);
  }

  /** A proposed fill for one run against the stored version; nothing is saved. */
  async fill(actor: UserActor, planId: string, body: FillCabinetRun): Promise<FillCabinetResult> {
    await this.on();
    const s = await this.scene(actor, planId, body.version);
    PlanCabinetsService.assertValid(s.scene, [body.run]);
    const filled = fillRun(body.run);
    const others = (s.scene.cabinet_runs ?? []).filter((r) => r.id !== body.run.id);
    const check = checkCabinets({ ...s.scene, cabinet_runs: [...others, filled.run] });
    const findings = check.findings.filter((f) => f.element_ids.includes(body.run.id));
    if (filled.reason === 'too_short' && !findings.some((f) => f.rule_id === 'CAB-02'))
      findings.unshift({
        rule_id: 'CAB-02',
        severity: 'error',
        basis: 'geometric',
        message: 'This run is too short for a module.',
        element_ids: [body.run.id],
        source: null,
      });
    return { run: filled.run, findings, closed: filled.closed };
  }

  /** W3.04: the runs of one family (`kitchen` includes runs without a family), or all. */
  private static family(
    runs: readonly PlanCabinetRun[],
    family?: 'kitchen' | 'wardrobe',
  ): PlanCabinetRun[] {
    return family ? runs.filter((r) => (r.family ?? 'kitchen') === family) : [...runs];
  }

  async cutList(
    actor: UserActor,
    planId: string,
    version?: number,
    family?: 'kitchen' | 'wardrobe',
  ): Promise<string> {
    await this.on();
    const s = await this.scene(actor, planId, version);
    return cutListCsv(
      PlanCabinetsService.family(s.scene.cabinet_runs ?? [], family).flatMap(runParts),
    );
  }

  async hardware(
    actor: UserActor,
    planId: string,
    version?: number,
    family?: 'kitchen' | 'wardrobe',
  ): Promise<string> {
    await this.on();
    const s = await this.scene(actor, planId, version);
    return hardwareCsv(
      cabinetHardware(PlanCabinetsService.family(s.scene.cabinet_runs ?? [], family)),
    );
  }
}
