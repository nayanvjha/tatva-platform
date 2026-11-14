import { Injectable, Logger } from '@nestjs/common';
import type {
  PlanExplainFallbackReason,
  PlanExplainRequest,
  PlanExplainResult,
  PlanExplanation,
  PlanFinding,
} from '@tatva/contracts';
import { explainFinding, explainVariant, planRuleEntry, validatePlan } from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { planExplainTurn, type PlanExplainModelCall } from './plan-explain';
import { PlanAiService } from './plan-ai.service';
import { PlansService } from './plans.service';

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/**
 * DS-046 explain service (sub-task 8, D-DS-272; proposal). One "Why?" answer on the member's own
 * stored plan: `PlansService.get` (the plan studio switch and the owner predicate: 404 for another
 * member's plan), the stored version must be the one the editor holds (409
 * `DESIGN_VERSION_CONFLICT`). The server recomputes the finding from the stored version (a rule id
 * and element ids the checker does not raise there are a 404) or generates the layouts again from
 * the stored brief (an index out of range, or no brief, is a 404); nothing a client sends is
 * trusted. The template answers; with `plan_explain` on (never in a seed) the model may reword it
 * through `PlanAiService.call` (one `ai_runs` row). Refusals fall back to the template. It writes
 * nothing.
 */
@Injectable()
export class PlanExplainService {
  private readonly log = new Logger(PlanExplainService.name);
  private readonly gapsLogged = new Set<string>();

  constructor(
    private readonly plans: PlansService,
    private readonly planAi: PlanAiService,
  ) {}

  async explain(
    actor: UserActor,
    planId: string,
    body: PlanExplainRequest,
  ): Promise<PlanExplainResult> {
    const detail = await this.plans.get(actor, planId);
    if (detail.current_version !== body.version)
      throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: detail.current_version });
    const plan = detail.scene;

    let template: PlanExplanation;
    let findings: PlanFinding[];
    let extra: (string | null)[] = [];
    const target = body.target;
    if (target.kind === 'finding') {
      const found = validatePlan(plan).find(
        (f) => f.rule_id === target.rule_id && sameIds(f.element_ids, target.element_ids),
      );
      if (!found) throw new ApiError('NOT_FOUND');
      if (!planRuleEntry(found.rule_id) && !this.gapsLogged.has(found.rule_id)) {
        // A catalogue gap: the coverage test should have caught it. Logged once, no plan text.
        this.gapsLogged.add(found.rule_id);
        this.log.warn(`plan rule catalogue has no entry for ${found.rule_id}`);
      }
      template = explainFinding(found, plan);
      findings = [found];
      extra = [found.message, found.source];
    } else {
      if (!plan.brief) throw new ApiError('NOT_FOUND');
      // int-4 (BF-043 follow-up): regenerate with the engine that made this plan (its stamp), so
      // explaining a v2 layout never falls back to v1, which now refuses briefs it cannot lay out
      // without a hard finding. Older plans carry no stamp: they are explained from v2's layouts.
      const stamp = plan.origin?.generator?.engine;
      const engine = stamp === 'v1' ? 'v1' : 'v2';
      const generated = await this.plans.generate(plan.brief, plan.site ?? undefined, engine);
      const v = generated.variants[target.index];
      if (!v) throw new ApiError('NOT_FOUND');
      template = explainVariant(v, plan.brief);
      findings = v.findings;
      extra = [v.title, ...(v.reasons ?? []).map((r) => r.text), String(v.findings.length)];
    }

    const run = (call: PlanExplainModelCall | null, offReason?: PlanExplainFallbackReason) =>
      planExplainTurn({
        template,
        findings,
        extraInputs: extra,
        call,
        ...(offReason ? { offReason } : {}),
      }).then(({ outcome: _outcome, ...result }) => result);

    const status = await this.planAi.status(actor);
    const reason = status.capabilities.plan_explain.reason;
    if (reason !== 'on')
      return run(null, reason === 'consent_required' ? 'consent_required' : 'ai_off');

    const call: PlanExplainModelCall = async (userText, opts) => {
      const res = await this.planAi.call(actor, 'plan_explain', {
        userText,
        inputsText: opts.inputsText,
        params: { plan_id: planId, version: body.version, rule_ids: opts.ruleIds },
      });
      return res.ok
        ? { ok: true, run_id: res.run_id, output: res.output }
        : { ok: false, run_id: res.run_id, issues: res.issues, error_code: res.error_code };
    };
    try {
      return await run(call);
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'AI_LIMIT_REACHED') return run(null, 'limit_reached');
      if (err.code === 'AI_CONSENT_REQUIRED') return run(null, 'consent_required');
      if (err.code === 'AI_DISABLED') return run(null, 'ai_off');
      return run(null, 'model_failed');
    }
  }
}
