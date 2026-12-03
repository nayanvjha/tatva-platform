import { Inject, Injectable } from '@nestjs/common';
import type { PanelsView, PlanScene, SavePanels } from '@tatva/contracts';
import { panelDxf, panelProblems, panelsView } from '@tatva/design';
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
 * Scenario 2 W3.05: wall panel designs of a plan (`/plans/{id}/panels`). Designs live in the plan
 * scene; pieces, the schedule and findings are computed by `@tatva/design` on every read. Read by
 * any reader (an older version needs history); replaced by the owner or an editor through the plan
 * store save (a viewer gets 403, a stranger 404, an old base version 409
 * DESIGN_VERSION_CONFLICT). A region past its wall or the floor height, or two overlapping designs,
 * is refused with 422 PANELS_INVALID naming the problem. Behind `features.plan_panels`.
 */
@Injectable()
export class PlanPanelsService {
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
    await this.flags.assertOn('plan_panels', () => new ApiError('NOT_FOUND'));
  }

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

  async get(actor: UserActor, planId: string, version?: number): Promise<PanelsView> {
    await this.on();
    const s = await this.scene(actor, planId, version);
    return panelsView(planId, s.version, s.scene);
  }

  async save(actor: UserActor, planId: string, body: SavePanels): Promise<PanelsView> {
    await this.on();
    const { plan, role } = await planAccess(this.db, actor.userId, planId, 'read');
    if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
    if (plan.current_version !== body.base_version)
      throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: plan.current_version });
    const stored = readStoredPlan(planId, plan.scene);
    const problems = panelProblems(stored, body.designs);
    if (problems.length) throw new ApiError('PANELS_INVALID', { problems });
    const saved = await this.plans.save(actor, planId, {
      base_version: body.base_version,
      scene: { ...stored, panel_designs: body.designs },
      note: 'Wall panels changed',
    });
    return this.get(actor, planId, saved.current_version);
  }

  async profile(
    actor: UserActor,
    planId: string,
    panelId: string,
    version?: number,
  ): Promise<string> {
    await this.on();
    const s = await this.scene(actor, planId, version);
    const v = panelsView(planId, s.version, s.scene).designs.find((d) => d.design.id === panelId);
    if (!v || v.orphan) throw new ApiError('NOT_FOUND');
    return panelDxf(v);
  }
}
