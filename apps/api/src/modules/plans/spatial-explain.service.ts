import { Injectable } from '@nestjs/common';
import type {
  SpatialExplainFallback,
  SpatialExplainRequest,
  SpatialExplainResult,
} from '@tatva/contracts';
import { dataLeavesIndia } from '@tatva/ai';
import {
  assertDataStaysInIndia,
  explainSpatialFinding,
  selectFindings,
  spatialExplainTemplate,
  spatialExplainUserText,
} from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { PlanAiService } from './plan-ai.service';
import { PlansService } from './plans.service';

/**
 * SI-008: one Spatial finding explained in plain words. The index and findings are recomputed from
 * the member's stored plan (a finding id the engine does not raise there is a 404); nothing a client
 * sends is trusted. The engine's template is always ready. When `ai.capabilities.spatial_explain` is
 * on, the member has agreed to AI and a route is set up in India, one gateway call (`spatial_explain`,
 * one `ai_runs` row) may reword it; the hook refuses any new number, advice or assessment wording.
 * Every refusal, limit, timeout or failure answers the template with a reason, never an error. The
 * returned finding is always the engine's: a model never sets a number, score, severity or verdict.
 */
@Injectable()
export class SpatialExplainService {
  constructor(
    private readonly plans: PlansService,
    private readonly planAi: PlanAiService,
    private readonly flags: FeatureFlagsService,
    private readonly settings: SettingsService,
  ) {}

  async explain(
    actor: UserActor,
    planId: string,
    body: SpatialExplainRequest,
  ): Promise<SpatialExplainResult> {
    await this.flags.assertOn('spatial_findings', () => new ApiError('NOT_FOUND'));
    const index = await this.plans.spatialIndex(actor, planId);
    const finding = selectFindings(index).find((f) => f.id === body.findingId);
    if (!finding) throw new ApiError('NOT_FOUND');
    const plain = (reason: SpatialExplainFallback) => explainSpatialFinding(finding, null, reason);

    const reason = await this.planAi.reasonFor(actor, 'spatial_explain');
    if (reason === 'consent_required') return plain('consent_required');
    if (reason === 'no_adapter') return plain('not_set_up');
    if (reason !== 'on') return plain('ai_off');

    // The India region guard (SI-008) before any model call: a route outside India is "not set up".
    const routes = await this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema);
    const route = routes.spatial_explain;
    try {
      if (route) assertDataStaysInIndia(route.region, dataLeavesIndia);
    } catch {
      return plain('not_set_up');
    }

    try {
      const res = await this.planAi.call(actor, 'spatial_explain', {
        userText: spatialExplainUserText([finding]),
        inputsText: [finding.statement, finding.reason, spatialExplainTemplate(finding)].join('\n'),
        params: { plan_id: planId, finding_ids: [finding.id] },
      });
      if (!res.ok) return plain('model_failed');
      const text = res.output.explanations.find((e) => e.finding_id === finding.id)?.text ?? null;
      return explainSpatialFinding(finding, text, 'model_failed');
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'AI_LIMIT_REACHED') return plain('limit_reached');
      if (err.code === 'AI_CONSENT_REQUIRED') return plain('consent_required');
      if (err.code === 'AI_DISABLED')
        return plain(err.details.reason === 'not_set_up' ? 'not_set_up' : 'ai_off');
      return plain('model_failed');
    }
  }
}
