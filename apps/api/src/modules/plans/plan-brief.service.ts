import { Injectable } from '@nestjs/common';
import { REDACTED_EMAIL, REDACTED_PHONE, stripPii } from '@tatva/ai';
import {
  PlanBriefDraft,
  type PlanBrief,
  type PlanBriefFallbackReason,
  type PlanBriefReadResult,
} from '@tatva/contracts';
import {
  DEFAULT_BRIEF,
  detectBriefLanguage,
  mergeBriefDraft,
  readBriefByGrammar,
  type BriefRead,
} from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { PlanAiService } from './plan-ai.service';

/** The stricter instruction added on a retry after a schema miss (the room assistant's pattern). */
export const PLAN_BRIEF_STRICT_SUFFIX =
  'Your last answer did not match the schema. Return only one JSON object that matches the schema exactly, with no other keys and no text outside it.';
/** Retries after a schema miss (two, as the room assistant). */
export const PLAN_BRIEF_RETRIES = 2;

/**
 * DS-044 brief reader (D-DS-232, D-DS-233; proposal). `read` always returns a result:
 *
 * 1. PII is stripped first; text that is empty after the strip is a 400.
 * 2. When `plan_brief` is on for this member (`PlanAiService.status`), the model is called through
 *    `PlanAiService.call` (gateway preflight, quota, PII, injection flag, the copy step and the
 *    hook, one `ai_runs` row per call). A schema miss is retried twice with a stricter suffix.
 * 3. The parsed `PlanBriefDraft` goes through the engine's `mergeBriefDraft`.
 * 4. On a switch that is off, consent missing, a limit reached, a hook refusal, a provider failure
 *    or a timeout, the PS-1 fixed grammar answers through the same merge (`reader: 'grammar'` with
 *    a `fallback_reason`).
 *
 * It never generates or stores a plan: generating layouts stays the person's own action.
 */
@Injectable()
export class PlanBriefService {
  constructor(private readonly planAi: PlanAiService) {}

  async read(
    actor: UserActor,
    text: string,
    base: PlanBrief = DEFAULT_BRIEF,
    now = new Date(),
  ): Promise<PlanBriefReadResult> {
    const said = stripPii(text).text;
    const left = said.split(REDACTED_EMAIL).join(' ').split(REDACTED_PHONE).join(' ').trim();
    if (!left)
      throw new ApiError(
        'VALIDATION_FAILED',
        { field: 'text' },
        'Write a few words about your home. Phone numbers and email addresses are removed before reading.',
      );

    const status = await this.planAi.status(actor);
    const reason = status.capabilities.plan_brief.reason;
    if (reason !== 'on')
      return this.grammar(
        said,
        base,
        reason === 'consent_required' ? 'consent_required' : 'ai_off',
      );

    let runId: string | undefined;
    try {
      for (let attempt = 0; attempt <= PLAN_BRIEF_RETRIES; attempt++) {
        const res = await this.planAi.call(
          actor,
          'plan_brief',
          { userText: said, ...(attempt ? { suffix: PLAN_BRIEF_STRICT_SUFFIX } : {}) },
          now,
        );
        runId = res.run_id;
        if (res.ok) {
          const draft = PlanBriefDraft.parse(res.output);
          return this.result(
            {
              reader: 'model',
              language: draft.language === 'other' ? detectBriefLanguage(said) : draft.language,
              ...mergeBriefDraft(draft, said, base),
            },
            { run_id: res.run_id },
          );
        }
        const schemaOnly =
          res.refusal === 'blocked_policy' &&
          res.issues.length > 0 &&
          res.issues.every((i) => i.rule === 'schema');
        if (!schemaOnly) break;
      }
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'AI_LIMIT_REACHED') {
        const until = err.details.reset_at;
        return this.grammar(said, base, 'limit_reached', {
          ...(typeof until === 'string' ? { paused_until: until } : {}),
        });
      }
      if (err.code === 'AI_CONSENT_REQUIRED') return this.grammar(said, base, 'consent_required');
      if (err.code === 'AI_DISABLED') return this.grammar(said, base, 'ai_off');
      return this.grammar(said, base, 'model_failed');
    }
    return this.grammar(said, base, 'model_failed', runId ? { run_id: runId } : {});
  }

  private grammar(
    said: string,
    base: PlanBrief,
    fallback_reason: PlanBriefFallbackReason,
    extra: Partial<PlanBriefReadResult> = {},
  ): PlanBriefReadResult {
    return this.result(readBriefByGrammar(said, base), { fallback_reason, ...extra });
  }

  private result(r: BriefRead, extra: Partial<PlanBriefReadResult>): PlanBriefReadResult {
    return {
      reader: r.reader,
      brief: r.brief,
      from_words: r.fromWords,
      needs: r.needs,
      questions: r.questions,
      language: r.language,
      ...(r.understood ? { understood: r.understood.slice(0, 40) } : {}),
      ...(r.ignored ? { ignored: r.ignored.slice(0, 40) } : {}),
      ...extra,
    };
  }
}
