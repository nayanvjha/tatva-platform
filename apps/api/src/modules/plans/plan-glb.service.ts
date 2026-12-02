import { Inject, Injectable } from '@nestjs/common';
import type { DbHandle } from '@tatva/db';
import { planToGlb, planVariantIds, type PlanGlbEmbedded } from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { DB } from '../../infra/infra.module';
import { DesignAssetsService } from '../catalogue/design-assets.service';
import { planAccess } from './plan-access';
import { PlanVersionsService } from './plan-versions.service';

/**
 * Embedded model bytes one plan GLB export may hold before it answers 413 (an ESTIMATE to tune:
 * about eight models at the W0.06 upload cap would pass a phone download comfortably).
 */
export const PLAN_GLB_MODEL_BUDGET_BYTES = 40 * 1024 * 1024;

/**
 * Scenario 2 W2.09: the plan as a GLB, built on request from a stored version and streamed (not
 * stored). Read access is the version read's own (a stranger gets 404, never a hint the plan
 * exists). Models are read server side from storage, only where their right allows
 * redistribution; the file's extras record which assets were embedded under which licence.
 */
@Injectable()
export class PlanGlbService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly versions: PlanVersionsService,
    private readonly assets: DesignAssetsService,
  ) {}

  async glb(
    actor: UserActor,
    planId: string,
    version?: number,
  ): Promise<{ glb: Uint8Array; embedded: PlanGlbEmbedded[]; version: number }> {
    const v =
      version ??
      (await planAccess(this.handle.db, actor.userId, planId, 'read')).plan.current_version;
    const detail = await this.versions.get(actor, planId, v);
    const models = await this.assets.exportVariantModels(
      planVariantIds(detail.scene),
      PLAN_GLB_MODEL_BUDGET_BYTES,
    );
    return { ...planToGlb(detail.scene, models), version: v };
  }
}
