import { Injectable } from '@nestjs/common';
import { REDACTED_EMAIL, REDACTED_PHONE, stripPii } from '@tatva/ai';
import type {
  PlanAssistantFallbackReason,
  PlanAssistantTurnRequest,
  PlanAssistantTurnResult,
  PlanScene,
} from '@tatva/contracts';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { planAssistantTurn, type PlanAssistantModelCall } from './plan-assistant';
import { PlanAiService } from './plan-ai.service';
import { PlansService } from './plans.service';

/**
 * DS-045 plan assistant service (sub-task 9, D-DS-263; proposal). One turn on the member's own
 * stored plan: `PlansService.get` (the plan studio switch and the owner predicate: 404 for another
 * member's plan), the stored version must be the one the editor holds (409
 * `DESIGN_VERSION_CONFLICT` otherwise), selection ids must name parts of the plan, and text that is
 * empty after the PII strip is a 400. With `plan_edit` off (every seed) the fixed reader answers;
 * when on, the model runs through `PlanAiService.call` (one `ai_runs` row per call, with
 * `injection_suspected`). AI refusals are never errors: they answer `reader: 'grammar'` with a
 * `fallback_reason`. It never writes `home_plans` or a version: applying is the editor's action,
 * and the normal save path checks the plan again on the server.
 */
@Injectable()
export class PlanAssistantService {
  constructor(
    private readonly plans: PlansService,
    private readonly planAi: PlanAiService,
  ) {}

  async turn(
    actor: UserActor,
    planId: string,
    body: PlanAssistantTurnRequest,
  ): Promise<PlanAssistantTurnResult> {
    const detail = await this.plans.get(actor, planId, 'write');
    if (detail.current_version !== body.version)
      throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: detail.current_version });
    const plan: PlanScene = detail.scene;
    const known = new Set([
      ...plan.rooms.map((r) => r.id),
      ...plan.walls.map((w) => w.id),
      ...plan.openings.map((o) => o.id),
    ]);
    if (body.selection.some((id) => !known.has(id)))
      throw new ApiError('VALIDATION_FAILED', { field: 'selection' });
    const said = stripPii(body.text).text;
    if (!said.split(REDACTED_EMAIL).join(' ').split(REDACTED_PHONE).join(' ').trim())
      throw new ApiError(
        'VALIDATION_FAILED',
        { field: 'text' },
        'Say the change in a few words. Phone numbers and email addresses are removed before reading.',
      );

    const base = { text: said, plan, selection: body.selection };
    const off = (offReason: PlanAssistantFallbackReason) =>
      planAssistantTurn({ ...base, call: null, offReason });
    const status = await this.planAi.status(actor);
    const reason = status.capabilities.plan_edit.reason;
    if (reason !== 'on') return off(reason === 'consent_required' ? 'consent_required' : 'ai_off');

    const call: PlanAssistantModelCall = async (userText, opts) => {
      const res = await this.planAi.call(actor, 'plan_edit', {
        userText,
        said: opts.said,
        params: { plan_id: planId, version: body.version, selection: body.selection },
        ...(opts.suffix ? { suffix: opts.suffix } : {}),
      });
      return res.ok
        ? { ok: true, run_id: res.run_id, output: res.output }
        : { ok: false, run_id: res.run_id, issues: res.issues, error_code: res.error_code };
    };
    try {
      const systemTexts = [await this.planAi.systemText('plan_edit')];
      return await planAssistantTurn({ ...base, call, systemTexts });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'AI_LIMIT_REACHED') return off('limit_reached');
      if (err.code === 'AI_CONSENT_REQUIRED') return off('consent_required');
      if (err.code === 'AI_DISABLED') return off('ai_off');
      return off('model_failed');
    }
  }
}
