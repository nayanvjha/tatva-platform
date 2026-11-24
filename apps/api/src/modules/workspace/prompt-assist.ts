import { Inject, Injectable } from '@nestjs/common';
import {
  dataLeavesIndia,
  INJECTION_RE,
  OUTPUT_HOOKS,
  stripPii,
  validateOutput,
  type AiRegistry,
  type JsonSchema,
} from '@tatva/ai';
import {
  AiProviderError,
  PromptAssistOutput,
  type AiRunErrorCode,
  type AiRunStatus,
  type PromptAssistResponse,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { AI_REGISTRY } from '../ai/registry.token';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** The Improve prompt row (seed 063), read by version; `p1` stays the capability's active brief. */
export const PROMPT_ASSIST_VERSION = 'a1';
/** One model call never waits longer than this (ESTIMATE, as the Studio's inline steps). */
export const PROMPT_ASSIST_TIMEOUT_MS = 20_000;
/** Output cap (ESTIMATE): a rewrite of at most 1000 characters. */
export const PROMPT_ASSIST_MAX_TOKENS = 600;
const JSON_ONLY =
  ' Your last answer could not be read. Answer with one JSON object only, matching the schema, with no text before or after it.';

/**
 * ARD 06 (task 21b): "Improve" in the describe box. An inline text step on the `design_spec` route
 * (the PlanAiService pattern): gateway preflight (flag, switch, kill switch, paused, route and
 * adapter, consent), personal details stripped, words that try to instruct the model refused with no
 * call, the fair-use limit of `design_spec` (not a room_redesign use), one model call with a timeout
 * and one retry on a malformed answer, the `design_spec` hook (no measurements, money or brands),
 * and one `ai_runs` row with its tokens and cost.
 */
@Injectable()
export class PromptAssistService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
  ) {}

  async improve(
    actor: UserActor,
    projectId: string,
    rawWords: string,
    max: number,
    now = new Date(),
  ): Promise<PromptAssistResponse> {
    const me = actor.userId;
    const { route, consentVersion } = await this.gateway.preflight(actor, 'design_spec');
    const words = stripPii(rawWords).text.trim();
    if (INJECTION_RE.test(words)) throw new ApiError('AI_POLICY_BLOCKED', { reason: 'injection' });
    const params = { kind: 'prompt_assist', project_id: projectId };
    const hash = AiGatewayService.inputHash([], params, words);
    const recent = await this.gateway.recentRun(me, 'design_spec', hash, now);
    if (recent?.status === 'done' && recent.output) {
      const replay = PromptAssistOutput.safeParse(recent.output);
      if (replay.success) return { prompt: replay.data.prompt.slice(0, max) };
    }
    await this.gateway.assertWithinLimits(me, 'design_spec', now);
    const [routes, providers] = await Promise.all([
      this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
      this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
    ]);
    let resolved;
    try {
      resolved = this.registry.resolve('design_spec', routes, providers);
    } catch {
      throw new ApiError('AI_DISABLED', { reason: 'no_adapter' });
    }
    const [prompt] = await this.handle.sql<
      { system: string; template: string; schema: Record<string, unknown> | string }[]
    >`
      SELECT system, template, schema FROM ai_prompts
       WHERE capability = 'design_spec' AND version = ${PROMPT_ASSIST_VERSION}`;
    if (!prompt) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const schema = (
      typeof prompt.schema === 'string' ? JSON.parse(prompt.schema) : prompt.schema
    ) as JsonSchema;
    const req: StructuredRequest = {
      capability: 'design_spec',
      model_id: resolved.modelId,
      prompt_version: PROMPT_ASSIST_VERSION,
      system: prompt.system,
      user_text: [prompt.template, `Length limit: ${max} characters.`, `Words: ${words}`]
        .join('\n')
        .slice(0, 8000),
      images: [],
      schema: schema,
      max_output_tokens: PROMPT_ASSIST_MAX_TOKENS,
    };

    const started = Date.now();
    let status: AiRunStatus = 'done';
    let errorCode: AiRunErrorCode | null = null;
    let output: PromptAssistOutput | null = null;
    let usage = { tokens_in: 0, tokens_out: 0 };
    let cost = 0;
    let provider = route.primary;
    let modelId = route.model_id;
    let region = route.region;
    const call = async (r: StructuredRequest): Promise<StructuredResult> => {
      let timer: NodeJS.Timeout | undefined;
      cost += resolved.primary.estimate('generateText', r).paise;
      return Promise.race([
        resolved.primary.generateText(r),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new AiProviderError('timeout', 'prompt_assist_timeout')),
            PROMPT_ASSIST_TIMEOUT_MS,
          );
        }),
      ]).finally(() => clearTimeout(timer));
    };
    try {
      let res: StructuredResult;
      try {
        res = await call(req);
      } catch (err) {
        if (!(err instanceof AiProviderError && err.kind === 'malformed')) throw err;
        res = await call({ ...req, system: `${req.system}${JSON_ONLY}` });
      }
      usage = { tokens_in: res.usage.tokens_in, tokens_out: res.usage.tokens_out };
      provider = res.provider;
      modelId = res.model_id;
      region = res.region;
      const verdict = validateOutput(res.output, schema);
      const issues = verdict.ok ? (OUTPUT_HOOKS.design_spec?.(res.output, {}) ?? []) : [];
      const parsed = PromptAssistOutput.safeParse(res.output);
      if (!verdict.ok || issues.length > 0 || !parsed.success) {
        status = 'blocked_policy';
        errorCode = verdict.ok ? 'POLICY_BLOCKED' : verdict.error_code;
      } else {
        output = parsed.data;
      }
    } catch (err) {
      status = 'failed';
      errorCode =
        err instanceof AiProviderError && err.kind === 'timeout'
          ? 'TIMED_OUT'
          : err instanceof AiProviderError && err.kind === 'policy'
            ? 'POLICY_BLOCKED'
            : err instanceof AiProviderError && err.kind === 'malformed'
              ? 'EMPTY_OUTPUT'
              : 'PROVIDER_UNAVAILABLE';
    }

    await this.handle.sql.begin(async (tx) => {
      const [run] = await tx<{ id: string }[]>`
        INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                             params, progress, consent_version, data_left_india, output, tokens_in, tokens_out,
                             cost_paise, latency_ms, error_code, started_at, finished_at)
        VALUES (${me}, 'design_spec', ${status}::ai_run_status, ${provider}, ${modelId}, ${region},
                ${PROMPT_ASSIST_VERSION}, ${hash}, ${JSON.stringify({ ...params, user_text: words })}::jsonb,
                ${JSON.stringify({ stage: 'storing' })}::jsonb, ${consentVersion}, ${dataLeavesIndia(region)},
                ${output ? JSON.stringify(output) : null}::jsonb, ${usage.tokens_in}, ${usage.tokens_out},
                ${status === 'failed' && usage.tokens_in === 0 ? 0 : cost}, ${Date.now() - started},
                ${errorCode}, to_timestamp(${started / 1000}), now())
        RETURNING id`;
      if (status === 'done')
        await tx`INSERT INTO ai_run_outputs (run_id, variant_index) VALUES (${run!.id}, 0)`;
      // Fair use of the inline step (ai.limits.design_spec), never a room_redesign use.
      const limits = await this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema);
      const periodMs = (limits?.design_spec?.period_days ?? 30) * 86_400_000;
      const periodStart = new Date(Math.floor(now.getTime() / periodMs) * periodMs)
        .toISOString()
        .slice(0, 10);
      await tx`
        INSERT INTO ai_usage (user_id, capability, period_start, count)
        VALUES (${me}, 'design_spec', ${periodStart}::date, 1)
        ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = ai_usage.count + 1`;
    });

    if (output) return { prompt: output.prompt.slice(0, max) };
    if (status === 'blocked_policy') throw new ApiError('AI_POLICY_BLOCKED', { reason: 'content' });
    throw new ApiError('AI_DISABLED', { reason: 'provider_unavailable' });
  }
}
