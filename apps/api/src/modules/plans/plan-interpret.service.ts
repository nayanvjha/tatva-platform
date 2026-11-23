import { Injectable } from '@nestjs/common';
import { INJECTION_RE, REDACTED_EMAIL, REDACTED_PHONE, stripPii } from '@tatva/ai';
import {
  PlanBriefDraft,
  PlanEditStep,
  type InterpretResult,
  type PlanAiCapability,
  type PlanAiInlineCapability,
  type PlanInterpretFallback,
  type PlanInterpretRequest,
  type PlanInterpretResponse,
} from '@tatva/contracts';
import { isInjectionAttempt, REFUSAL_MESSAGES } from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { PlanAiService } from './plan-ai.service';
import { planExplainTurn } from './plan-explain';
import {
  briefDraftToResult,
  editStepToResult,
  explainTemplate,
  explanationToResult,
  interpretEditUserText,
  notUnderstood,
  planInterpretRules,
  ruleIdsInText,
} from './plan-interpret';

/** The capability each purpose uses (seed 034: all three false). */
/** The plan capabilities that run inline (SI-008's `spatial_explain` is inline but not a Studio one). */
type InterpretCapability = Extract<PlanAiInlineCapability, PlanAiCapability>;

export const INTERPRET_CAPABILITY: Record<PlanInterpretRequest['purpose'], InterpretCapability> =
  {
    brief: 'plan_brief',
    edit: 'plan_edit',
    explain: 'plan_explain',
  };

/** Retries after a schema miss (two, as DS-044 and DS-045). */
export const PLAN_INTERPRET_RETRIES = 2;
/** The stricter instruction added on a retry (the DS-044 wording). */
export const PLAN_INTERPRET_STRICT_SUFFIX =
  'Your last answer did not match the schema. Return only one JSON object that matches the schema exactly, with no other keys and no text outside it.';

/** The fake adapter's planted-output marker (test harness only); never part of the person's words. */
const PLANTED = '[[fake:output]]';

/**
 * BF-110 stateless interpret (D-BF-1100, D-BF-1103; REVIEW). Always answers in the
 * `InterpretResult` shape:
 *
 * 1. PII is stripped first; text that is empty after the strip is a 400.
 * 2. Injection (`INJECTION_RE`, and the rule reader's own Hindi and Hinglish list) is refused at
 *    once, before any switch is read; no model is called.
 * 3. With the purpose's capability off for this member (every seed, MVP-D-003) the server's
 *    rule-based reader answers with `fallback: 'switch_off'` (or `consent_required`).
 * 4. Otherwise `PlanAiService.call` runs (gateway preflight, quota, PII, the `plan_*` hook, one
 *    `ai_runs` row per call) and the output is converted by `plan-interpret.ts`. A hook refusal is
 *    `not_understood` from the model; a limit, a timeout or a provider failure hands the turn to
 *    the rule-based reader with the reason.
 *
 * It reads and stores no plan and needs none (web plans live in the browser until SD-01).
 */
@Injectable()
export class PlanInterpretService {
  constructor(private readonly planAi: PlanAiService) {}

  async interpret(actor: UserActor, body: PlanInterpretRequest): Promise<PlanInterpretResponse> {
    const said = stripPii(body.text).text;
    const left = said.split(REDACTED_EMAIL).join(' ').split(REDACTED_PHONE).join(' ').trim();
    if (!left)
      throw new ApiError(
        'VALIDATION_FAILED',
        { field: 'text' },
        'Write a few words. Phone numbers and email addresses are removed before reading.',
      );
    const words = said.split(PLANTED)[0]!.trim();
    const input = { ...body, text: words || said };
    if (INJECTION_RE.test(words) || isInjectionAttempt(words))
      return {
        result: {
          kind: 'refusal',
          reader: 'rule',
          reason: 'injection',
          message: REFUSAL_MESSAGES.injection,
        },
        reader: 'rule',
      };

    const rules = (fallback: PlanInterpretFallback): PlanInterpretResponse => ({
      result: planInterpretRules(input),
      reader: 'rule',
      fallback,
    });
    const model = (result: InterpretResult): PlanInterpretResponse =>
      result.reader === 'model' ? { result, reader: 'model' } : { result, reader: 'rule' };

    const capability = INTERPRET_CAPABILITY[body.purpose];
    const status = await this.planAi.status(actor);
    const reason = status.capabilities[capability].reason;
    if (reason !== 'on')
      return rules(reason === 'consent_required' ? 'consent_required' : 'switch_off');

    try {
      if (body.purpose === 'explain') {
        const ids = body.rule_ids?.length ? body.rule_ids : ruleIdsInText(words);
        const template = explainTemplate(ids);
        if (!template.citations.length) return rules('error');
        const out = await planExplainTurn({
          template,
          findings: [],
          call: async (userText, opts) => {
            const res = await this.planAi.call(actor, 'plan_explain', {
              userText,
              inputsText: opts.inputsText,
              params: { rule_ids: opts.ruleIds },
            });
            return res.ok
              ? { ok: true, run_id: res.run_id, output: res.output }
              : { ok: false, run_id: res.run_id, issues: res.issues, error_code: res.error_code };
          },
        });
        if (out.outcome.reader === 'model')
          return model(explanationToResult(out.explanation, 'model'));
        return rules(out.fallback_reason === 'limit_reached' ? 'limit_reached' : 'error');
      }

      const userText = body.purpose === 'edit' ? interpretEditUserText(body.context, said) : said;
      for (let attempt = 0; attempt <= PLAN_INTERPRET_RETRIES; attempt++) {
        const res = await this.planAi.call(actor, capability, {
          userText,
          said: words,
          ...(attempt ? { suffix: PLAN_INTERPRET_STRICT_SUFFIX } : {}),
        });
        if (res.ok) {
          if (body.purpose === 'brief') {
            const draft = PlanBriefDraft.safeParse(res.output);
            return model(
              draft.success
                ? briefDraftToResult(draft.data, words, body.context.requirements)
                : notUnderstood('model'),
            );
          }
          const step = PlanEditStep.safeParse(res.output);
          return model(step.success ? editStepToResult(step.data) : notUnderstood('model'));
        }
        if (res.error_code === 'TIMED_OUT') return rules('timeout');
        if (res.refusal === 'unavailable') return rules('error');
        const schemaOnly = res.issues.length > 0 && res.issues.every((i) => i.rule === 'schema');
        if (!schemaOnly) return model(notUnderstood('model'));
      }
      return rules('error');
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'AI_LIMIT_REACHED') return rules('limit_reached');
      if (err.code === 'AI_CONSENT_REQUIRED') return rules('consent_required');
      if (err.code === 'AI_DISABLED') return rules('switch_off');
      return rules('error');
    }
  }
}
