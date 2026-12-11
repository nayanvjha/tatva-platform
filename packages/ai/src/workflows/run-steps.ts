import type { WorkflowPlan } from './plan';
import { isProviderStep, type WorkflowExecutor, type WorkflowStep } from './types';

/**
 * AHS-P02.6: the first executor of the AI3-05 router, for `engine` steps only (doc 18 section 8,
 * doc 32 C5: extend the router, no new orchestrator). It walks a `WorkflowPlan` in order, runs
 * each engine step through a closed tool map of injected handlers, and writes one step event per
 * step through an injected sink (the API writes them as `ai_run_events` rows under the parent run;
 * engine steps are events, never new `ai_runs` rows, doc 18 rule 5). It stops at the first failed,
 * refused or cancelled step, and at the first `human` step with `awaiting_approval`.
 *
 * It never calls a model. A `claude` or `gemini` step counts only when its output was made
 * elsewhere (`provided`, for example the `part_model` proposal stored in `ai_runs.output`) or the
 * plan reuses it; otherwise it is refused as not supported by this executor. `retrieval` steps are
 * refused the same way. Pure: no clock, database or queue of its own.
 */

/** The only engine tools this executor runs. Any other tool string fails its step. */
export const ENGINE_TOOLS = ['compile_part_spec', 'geom_eval', 'part_checks'] as const;
export type EngineTool = (typeof ENGINE_TOOLS)[number];

export function isEngineTool(tool: string | undefined): tool is EngineTool {
  return (ENGINE_TOOLS as readonly string[]).includes(tool ?? '');
}

/** The `ai_run_events.outcome` values (doc 18 section 7). */
export const STEP_OUTCOMES = [
  'ok',
  'reused',
  'refused',
  'failed',
  'timed_out',
  'cancelled',
] as const;
export type StepOutcome = (typeof STEP_OUTCOMES)[number];

/** Why a step did not run as asked; a fixed code, never free text from a handler or a model. */
export type StepReason =
  | 'executor_not_supported'
  | 'unknown_tool'
  | 'no_handler'
  | 'no_output'
  | 'handler_error'
  | 'cancelled';

/** What the handler of one engine step sees: the step and every earlier step's output. */
export interface EngineStepInput {
  step: WorkflowStep;
  input_hash: string;
  /** Outputs of earlier steps, keyed by the step's `produces` name. */
  outputs: Readonly<Record<string, unknown>>;
  signal?: AbortSignal;
}

/** Extra audit facts a handler adds to its event (doc 18 section 7). */
export interface StepEventFacts {
  executor_id?: string | null;
  executor_version?: string | null;
  compiler_version?: string | null;
  spec_hash?: string | null;
  plan_version?: number | null;
  [key: string]: unknown;
}

export interface EngineStepResult {
  outcome: StepOutcome;
  output?: unknown;
  /** A fixed reason code for a step that did not end `ok`. */
  reason?: string;
  facts?: StepEventFacts;
}

export type EngineHandler = (input: EngineStepInput) => Promise<EngineStepResult>;
export type EngineHandlers = Partial<Record<EngineTool, EngineHandler>>;

/** One step event, the shape of an `ai_run_events` row without its ids. */
export interface WorkflowStepEvent {
  step: string;
  started_at: Date;
  finished_at: Date;
  outcome: StepOutcome;
  latency_ms: number;
  detail: {
    executor: WorkflowExecutor;
    tool: string | null;
    spec_hash: string | null;
    plan_version: number | null;
    executor_id: string | null;
    executor_version: string | null;
    compiler_version: string | null;
    reason?: string;
    [key: string]: unknown;
  };
}

export interface RunStepsContext {
  /** Writes one step event; an error here stops the run (no step runs unaudited). */
  sink: (event: WorkflowStepEvent) => Promise<void> | void;
  /** Facts every event carries (the run's spec hash, plan version, compiler version). */
  facts?: StepEventFacts;
  /** Outputs of provider steps made elsewhere, keyed by step id (the stored proposal). */
  provided?: Readonly<Record<string, unknown>>;
  /** Milliseconds; injected so tests are exact. Defaults to `Date.now`. */
  now?: () => number;
  signal?: AbortSignal;
}

export type RunStepsStatus =
  'awaiting_approval' | 'done' | 'refused' | 'failed' | 'timed_out' | 'cancelled';

export interface RunStepsResult {
  status: RunStepsStatus;
  /** The step the run stopped at (the human step, or the step that did not end `ok`). */
  stopped_at: string | null;
  /** Every step's output by its `produces` name. */
  outputs: Record<string, unknown>;
  steps: { id: string; outcome: StepOutcome; reason?: string }[];
}

const STOPPING: Partial<Record<StepOutcome, RunStepsStatus>> = {
  refused: 'refused',
  failed: 'failed',
  timed_out: 'timed_out',
  cancelled: 'cancelled',
};

/** Runs the engine steps of one plan. See the file comment. */
export async function runEngineSteps(
  plan: WorkflowPlan,
  handlers: EngineHandlers,
  ctx: RunStepsContext,
): Promise<RunStepsResult> {
  const now = ctx.now ?? Date.now;
  const outputs: Record<string, unknown> = {};
  const done: RunStepsResult['steps'] = [];
  const base = ctx.facts ?? {};

  for (const planned of plan.steps) {
    const { step } = planned;
    if (planned.action === 'omitted') continue;
    if (planned.action === 'await_human')
      return { status: 'awaiting_approval', stopped_at: step.id, outputs, steps: done };

    const started = now();
    let result: EngineStepResult;
    if (ctx.signal?.aborted) result = { outcome: 'cancelled', reason: 'cancelled' };
    else if (isProviderStep(step)) {
      const made = ctx.provided?.[step.id];
      result =
        made !== undefined
          ? { outcome: 'reused', output: made }
          : planned.action === 'reuse'
            ? { outcome: 'reused' }
            : { outcome: 'refused', reason: 'executor_not_supported' };
    } else if (step.executor !== 'engine')
      result = { outcome: 'refused', reason: 'executor_not_supported' };
    else if (!isEngineTool(step.tool)) result = { outcome: 'failed', reason: 'unknown_tool' };
    else {
      const handler = handlers[step.tool];
      if (!handler) result = { outcome: 'failed', reason: 'no_handler' };
      else {
        try {
          result = await handler({
            step,
            input_hash: planned.input_hash,
            outputs,
            ...(ctx.signal ? { signal: ctx.signal } : {}),
          });
          if (result.outcome === 'ok' && result.output === undefined)
            result = { ...result, outcome: 'failed', reason: 'no_output' };
        } catch {
          // The handler's message may hold a value from the plan; the event keeps a code only.
          result = { outcome: 'failed', reason: 'handler_error' };
        }
      }
    }
    const finished = now();
    const facts = { ...base, ...result.facts };
    await ctx.sink({
      step: step.id,
      started_at: new Date(started),
      finished_at: new Date(finished),
      outcome: result.outcome,
      latency_ms: Math.max(0, Math.round(finished - started)),
      detail: {
        ...facts,
        executor: step.executor,
        tool: step.tool ?? null,
        spec_hash: facts.spec_hash ?? null,
        plan_version: facts.plan_version ?? null,
        executor_id: facts.executor_id ?? null,
        executor_version: facts.executor_version ?? null,
        compiler_version: facts.compiler_version ?? null,
        ...(result.reason ? { reason: result.reason } : {}),
      },
    });
    done.push({
      id: step.id,
      outcome: result.outcome,
      ...(result.reason ? { reason: result.reason } : {}),
    });
    if (result.output !== undefined) outputs[step.produces] = result.output;
    const stop = STOPPING[result.outcome];
    if (stop) return { status: stop, stopped_at: step.id, outputs, steps: done };
  }
  return { status: 'done', stopped_at: null, outputs, steps: done };
}
