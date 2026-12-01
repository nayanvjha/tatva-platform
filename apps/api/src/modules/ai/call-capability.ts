import { dataLeavesIndia, type ResolvedRoute } from '@tatva/ai';
import {
  AiProviderError,
  type AiCapability,
  type AiProvider,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import type { Sql } from 'postgres';
import { ApiError } from '../../common/errors/api-error';
import { SETTING } from '../settings/keys';
import type { SettingsService } from '../settings/settings.service';
import type { AiGatewayService } from './gateway.service';
import { pgArray } from './sql-values';

/**
 * W0.05 Part B (AD-S2-09, one Tatva AI call path): the only place in the API that calls an adapter
 * resolved from `ai.routes`. The five inline paths (photo intake, design assistant, plan Tatva AI,
 * prompt assist, workspace turn) go through it, so retry, fallback, validation, usage and the
 * answering model are handled the same way everywhere. The model proposes; code decides: an answer
 * that fails its zod contract is a failed attempt, never a silent pass.
 *
 * The rules follow the worker's J-30 ladder (apps/worker/src/ai/run.ts `attempt`), shortened for a
 * request the member is waiting on:
 * - `rate_limited` and `unavailable` are retried once on the same route after a short pause, then
 *   the fallback route is tried;
 * - `timeout`, `malformed` and an answer that fails `validate` go straight to the fallback (no
 *   retry on the same route, so the worst case is one timeout per route);
 * - `policy`, `refused`, `oversize`, `bad_request` and `input_rejected` end the call at once: a
 *   provider refusal is never retried elsewhere.
 * There is no extra provider call on success. When every route fails, the last error is rethrown so
 * each path keeps the error code it answered before.
 *
 * Grep test: apps/api/test/single-call-site.test.ts.
 */

/** Pause before the one retry on the same route (rate limited or unavailable). */
export const CALL_RETRY_PAUSE_MS = 250;

const RETRYABLE = new Set(['rate_limited', 'unavailable']);
const FAIL_OVER = new Set(['rate_limited', 'unavailable', 'timeout', 'malformed']);
/**
 * PR #26 review: failed attempts the provider has already worked on, so they may be billed. A
 * timeout does not abort the request, and a malformed, refused or policy answer was generated. A
 * rate limit, an outage and a rejected request are refused before any work and cost nothing.
 */
const BILLED_FAILURES = new Set(['timeout', 'malformed', 'refused', 'policy']);

/** The paise of every billed attempt a failed `callCapability` made (0 when none was billed). */
const SPENT = Symbol('capability_spent_paise');
export function spentOf(err: unknown): number {
  const v =
    typeof err === 'object' && err !== null ? (err as { [SPENT]?: number })[SPENT] : undefined;
  return typeof v === 'number' ? v : 0;
}

/** An answer that failed its contract on every route; carries the last output for the path's own mapping. */
export class CapabilityOutputInvalid extends AiProviderError {
  override name = 'CapabilityOutputInvalid';
  constructor(
    readonly output: unknown,
    readonly reason: unknown,
    /** The last answer's usage, its adapter estimate and who answered (the row keeps them). */
    readonly answer: {
      usage: { tokens_in: number; tokens_out: number };
      cost_paise: number;
      provider: string;
      model_id: string;
      region: string;
    },
  ) {
    super('malformed', 'output_invalid');
  }
}

export type CapabilityOp = 'generateText' | 'analyseImage';

export interface CallCapabilityInput<T> {
  resolved: ResolvedRoute;
  op: CapabilityOp;
  req: StructuredRequest;
  timeoutMs: number;
  /** The message of the timeout error (each path keeps its own, for logs and tests). */
  timeoutMessage: string;
  /** The zod contract of the answer (`Schema.parse`); throwing makes the attempt a failed one. */
  validate?: (output: unknown) => T;
  /** Tests only: replaces the retry pause. */
  sleep?: (ms: number) => Promise<void>;
}

export interface CapabilityAnswer<T> {
  /** The validated answer (the raw output when no `validate` is given). */
  output: T;
  raw: unknown;
  usage: { tokens_in: number; tokens_out: number };
  /**
   * The adapter estimate of every attempt that may be billed: the answer, plus any earlier attempt
   * that timed out, came back malformed, failed `validate` or was refused (PR #26 review).
   */
  cost_paise: number;
  provider: string;
  model_id: string;
  region: string;
  /** The answering model when a fallback answered; null when the primary did (`ai_runs.answered_model`). */
  answered_model: string | null;
  /** Adapter calls made, including failed ones. */
  calls: number;
}

interface Route {
  adapter: AiProvider;
  modelId: string;
  fallback: boolean;
}

/** The routes in order: the primary, then the fallback with its own model (ARD 03B). */
export function routesOf(resolved: ResolvedRoute): Route[] {
  return [
    { adapter: resolved.primary, modelId: resolved.modelId, fallback: false },
    ...(resolved.fallback
      ? [
          {
            adapter: resolved.fallback,
            modelId: resolved.fallbackModelId ?? resolved.modelId,
            fallback: true,
          },
        ]
      : []),
  ];
}

/** The paise one call of this request would cost on the primary route (the envelope reserve). */
export function estimateCall(
  resolved: ResolvedRoute,
  op: CapabilityOp,
  req: StructuredRequest,
): number {
  return Math.max(0, resolved.primary.estimate(op, { ...req, model_id: resolved.modelId }).paise);
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AiProviderError('timeout', message)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** One answer through the routes (see the file comment for the rules). */
export async function callCapability<T = unknown>(
  input: CallCapabilityInput<T>,
): Promise<CapabilityAnswer<T>> {
  const sleep = input.sleep ?? defaultSleep;
  let last: unknown = new AiProviderError('unavailable', 'no_route');
  let calls = 0;
  let spent = 0;
  const fail = (err: unknown): unknown => {
    if (typeof err === 'object' && err !== null) (err as { [SPENT]?: number })[SPENT] = spent;
    return err;
  };
  for (const route of routesOf(input.resolved)) {
    const req = { ...input.req, model_id: route.modelId };
    for (let i = 0; i <= 1; i++) {
      let res: StructuredResult;
      calls += 1;
      try {
        res = await withTimeout(
          input.op === 'analyseImage'
            ? route.adapter.analyseImage(req)
            : route.adapter.generateText(req),
          input.timeoutMs,
          input.timeoutMessage,
        );
      } catch (err) {
        last = err;
        if (!(err instanceof AiProviderError)) throw fail(err);
        if (BILLED_FAILURES.has(err.kind))
          spent += Math.max(0, route.adapter.estimate(input.op, req).paise);
        if (RETRYABLE.has(err.kind) && i === 0) {
          await sleep(CALL_RETRY_PAUSE_MS);
          continue;
        }
        if (FAIL_OVER.has(err.kind)) break;
        throw fail(err);
      }
      spent += Math.max(0, route.adapter.estimate(input.op, req).paise);
      const answered = {
        usage: { tokens_in: res.usage.tokens_in, tokens_out: res.usage.tokens_out },
        cost_paise: spent,
        provider: res.provider,
        model_id: res.model_id,
        region: res.region,
      };
      let output: T;
      try {
        output = input.validate ? input.validate(res.output) : (res.output as T);
      } catch (reason) {
        last = new CapabilityOutputInvalid(res.output, reason, answered);
        break;
      }
      return {
        output,
        raw: res.output,
        ...answered,
        answered_model: route.fallback ? res.model_id : null,
        calls,
      };
    }
  }
  throw fail(last);
}

// ---------------------------------------------------------------------------------------------
// The usage row and the envelope reserve
// ---------------------------------------------------------------------------------------------

export interface CapabilityRunStart {
  userId: string;
  capability: AiCapability;
  promptVersion: string;
  inputHash: string;
  consentVersion: string;
  route: { primary: string; model_id: string; region: string };
  /** The estimate reserved against `ai.envelope_paise_month` (see `estimateCall`). */
  estimatePaise: number;
  /** The member files the call reads (photo intake). */
  inputFileIds?: string[];
  /** Params known before the call (photo intake: `{ stage: 'intake' }`, which keeps it off run lists). */
  params?: Record<string, unknown>;
}

export interface CapabilityRunFinish {
  status: 'done' | 'failed' | 'blocked_policy' | 'unclear_photo';
  provider: string;
  model_id: string;
  region: string;
  answered_model: string | null;
  prompt_version?: string;
  /** The hash when the path knows its final params only after the call. */
  input_hash?: string;
  params: Record<string, unknown>;
  progress?: Record<string, unknown>;
  output: unknown;
  tokens_in: number;
  tokens_out: number;
  cost_paise: number;
  error_code: string | null;
  started: number;
  nonce?: string | null;
}

type Query = Pick<Sql, 'begin'> & Sql;

/**
 * The one `ai_runs` usage row of an inline call. `start` reserves the estimate under the global
 * `ai_envelope` lock (the key W0.02 Part 5 uses in `createRun`) and inserts the row in one short
 * transaction of its own, never the caller's, and never across a provider call. The row is
 * provisional until `finish`: status `cancelled`, no error code, `finished_at` null, progress stage
 * `calling` and the estimate in `cost_paise` (a row left so by a crashed process reads as a call
 * that never finished, and keeps its estimate in the month spend). `cancelled` is neither listed on
 * Home (H-11 lists failed runs) nor counted as a failure. `monthSpend` already sums `cost_paise` of every row this month, so
 * a second request that starts while this one is in flight sees the reservation. The status is not
 * active (`queued`, `running`, `partial`), so the row never takes the member's one active run per
 * capability (0067), a `max_active` slot, or a reaper pass. `finish` writes the real outcome on the
 * same row; `settle` (always in a `finally`) closes a row that `finish` never reached: kept as
 * failed with its estimate when a provider call was made, cancelled at no cost when none was.
 */
export class CapabilityRun {
  private called = false;
  /** What the provider calls so far may have cost (kept by `settle` when `finish` never ran). */
  private spent = 0;

  private constructor(
    readonly id: string,
    private readonly sql: Query,
  ) {}

  static async start(
    deps: { sql: Query; gateway: AiGatewayService; settings: SettingsService },
    input: CapabilityRunStart,
    now = new Date(),
  ): Promise<CapabilityRun> {
    const envelope = await deps.settings.getOptional(
      SETTING.aiEnvelope.key,
      SETTING.aiEnvelope.schema,
    );
    const estimate = Math.max(0, Math.round(input.estimatePaise));
    const id = await deps.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('ai_envelope'))`;
      if (
        envelope !== undefined &&
        (await deps.gateway.monthSpend(
          now,
          tx as unknown as Parameters<AiGatewayService['monthSpend']>[1],
        )) +
          estimate >
          envelope
      )
        throw new ApiError('AI_DISABLED', { reason: 'paused' });
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                             consent_version, data_left_india, cost_paise, progress, started_at,
                             input_file_ids, params)
        VALUES (${input.userId}, ${input.capability}::ai_capability, 'cancelled', ${input.route.primary},
                ${input.route.model_id}, ${input.route.region}, ${input.promptVersion}, ${input.inputHash},
                ${input.consentVersion}, ${dataLeavesIndia(input.route.region)}, ${estimate},
                ${JSON.stringify({ stage: 'calling' })}::jsonb, ${now.toISOString()}::timestamptz,
                ${pgArray(input.inputFileIds ?? [])}::uuid[], ${JSON.stringify(input.params ?? {})}::jsonb)
        RETURNING id`;
      return row!.id;
    });
    return new CapabilityRun(id, deps.sql);
  }

  /** `callCapability` for this run (marks that a provider call was made). */
  async call<T>(input: CallCapabilityInput<T>): Promise<CapabilityAnswer<T>> {
    this.called = true;
    try {
      const answer = await callCapability(input);
      this.spent += answer.cost_paise;
      return answer;
    } catch (err) {
      this.spent += err instanceof CapabilityOutputInvalid ? err.answer.cost_paise : spentOf(err);
      throw err;
    }
  }

  /** The real outcome on the provisional row, inside the caller's final write transaction. */
  async finish(tx: Sql, f: CapabilityRunFinish): Promise<string> {
    const [row] = await tx<{ id: string }[]>`
      UPDATE ai_runs
         SET status = ${f.status}::ai_run_status, provider = ${f.provider}, model_id = ${f.model_id},
             region = ${f.region}, answered_model = ${f.answered_model},
             prompt_version = coalesce(${f.prompt_version ?? null}, prompt_version),
             input_hash = coalesce(${f.input_hash ?? null}, input_hash),
             params = ${JSON.stringify(f.params)}::jsonb,
             progress = ${JSON.stringify(f.progress ?? { stage: 'storing' })}::jsonb,
             data_left_india = ${dataLeavesIndia(f.region)},
             output = ${f.output ? JSON.stringify(f.output) : null}::jsonb,
             tokens_in = ${f.tokens_in}, tokens_out = ${f.tokens_out}, cost_paise = ${Math.max(0, Math.round(f.cost_paise))},
             latency_ms = ${Date.now() - f.started}, error_code = ${f.error_code},
             nonce = coalesce(${f.nonce ?? null}, nonce),
             started_at = to_timestamp(${f.started / 1000}), finished_at = now()
       WHERE id = ${this.id}
       RETURNING id`;
    return row!.id;
  }

  /** Closes the row if `finish` never committed (an error, a replay, a rolled-back write). */
  async settle(): Promise<void> {
    await this.sql`
      UPDATE ai_runs
         SET status = ${this.called ? 'failed' : 'cancelled'}::ai_run_status,
             cost_paise = CASE WHEN ${this.called} THEN greatest(cost_paise, ${Math.round(this.spent)}) ELSE 0 END,
             error_code = CASE WHEN ${this.called} THEN 'PROVIDER_UNAVAILABLE' ELSE NULL END,
             finished_at = now()
       WHERE id = ${this.id} AND finished_at IS NULL`;
  }
}
