import {
  PLAN_INTERPRET_TEXT_MAX,
  PlanAiStatus,
  PlanInterpretResponse,
  type DesignContext,
  type InterpretReader,
  type InterpretResult,
  type PlanInterpretPurpose,
} from '@tatva/contracts';
import { useEffect, useMemo, useState } from 'react';

/**
 * BF-110 (D-BF-1100 to D-BF-1102, REVIEW): the one way the Plan Studio asks who understands the
 * person's words. Two interpreters share one interface:
 *
 * - `localInterpreter`: the rule-based reader of the screen that asks (each screen passes its own
 *   `rules` function: the conversation's `ruleInterpretNow`, the describe step's brief reader, the
 *   assistant panel's `grammarTurn`). No network call. Its answer is always `reader: 'rule'`.
 * - `remoteInterpreter`: `POST /api/v1/plans/interpret`. It aborts after 10 s (spec `07` section
 *   8; the API keeps its own 20 s, D-BF-1101), and on a timeout, a network error, a 4xx or 5xx, a
 *   malformed answer or a rule-based answer from the server it returns the screen's own rule-based
 *   answer with the reason. Only a valid `reader: 'model'` answer from the API is a model answer.
 *
 * `chooseInterpreter` picks the local one unless all three hold: the server switch
 * `PLAN_STUDIO_MODEL_PATH` is `on`, the person is signed in, and `GET /plans/ai/status` reports the
 * purpose's capability on. Every switch is off (MVP-D-003), so the local interpreter answers
 * everywhere today, and no request is made at all while `PLAN_STUDIO_MODEL_PATH` is off.
 */

/** The browser's limit for one remote answer (spec `07` section 8). */
export const MODEL_PATH_TIMEOUT_MS = 10_000;
export const INTERPRET_URL = '/api/v1/plans/interpret';
export const AI_STATUS_URL = '/api/v1/plans/ai/status';

/** Plain copy for the model path (D-BF-1102): no "AI" word outside `HONESTY_LABELS`. */
export const MODEL_PATH_COPY = {
  fallback: 'The usual reader answered this time.',
  reading: 'Reading your words',
} as const;

/** Why the rule-based reader answered on the remote path (absent when a model answered). */
export type InterpretFallback = 'switch_off' | 'timeout' | 'error' | 'signed_out';

export interface InterpretInput {
  text: string;
  context: DesignContext;
  purpose: PlanInterpretPurpose;
  /** `explain` only: the rule ids asked about. */
  rule_ids?: string[];
  /** The asking screen's own rule-based reader (used locally and for every fallback). */
  rules: () => InterpretResult | Promise<InterpretResult>;
}

export interface InterpretOutcome {
  result: InterpretResult;
  reader: InterpretReader;
  fallback?: InterpretFallback;
}

export interface Interpreter {
  kind: 'local' | 'remote';
  interpret(input: InterpretInput): Promise<InterpretOutcome>;
}

/** A rule-based answer can never carry the model's reader (so never the model label). */
const asRule = (r: InterpretResult): InterpretResult =>
  r.reader === 'rule' ? r : { ...r, reader: 'rule' };

const fallbacks = new WeakMap<InterpretResult, InterpretFallback>();

/** The result the screen shows, remembered with its fallback (for the plain line under it). */
function rulesOutcome(result: InterpretResult, fallback?: InterpretFallback): InterpretOutcome {
  const r = asRule(result);
  if (fallback) fallbacks.set(r, fallback);
  return { result: r, reader: 'rule', ...(fallback ? { fallback } : {}) };
}

/** The fallback a shown result came with this session, if any (not kept across a reload). */
export const fallbackOf = (result: InterpretResult | undefined): InterpretFallback | undefined =>
  result ? fallbacks.get(result) : undefined;

/** True when the plain "The usual reader answered this time." line belongs under a reply. */
export const showsFallbackLine = (fallback: InterpretFallback | undefined): boolean =>
  fallback === 'timeout' || fallback === 'error';

export const localInterpreter: Interpreter = {
  kind: 'local',
  async interpret(input) {
    return rulesOutcome(await input.rules());
  },
};

export interface RemoteOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function remoteInterpreter(opts: RemoteOptions = {}): Interpreter {
  const timeoutMs = opts.timeoutMs ?? MODEL_PATH_TIMEOUT_MS;
  return {
    kind: 'remote',
    async interpret(input) {
      const fetchImpl = opts.fetch ?? globalThis.fetch.bind(globalThis);
      const fallback = async (why: InterpretFallback) => rulesOutcome(await input.rules(), why);
      const ctrl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, timeoutMs);
      let body: unknown;
      try {
        const res = await fetchImpl(INTERPRET_URL, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            text: input.text.slice(0, PLAN_INTERPRET_TEXT_MAX),
            purpose: input.purpose,
            context: input.context,
            ...(input.rule_ids?.length ? { rule_ids: input.rule_ids.slice(0, 6) } : {}),
          }),
          signal: ctrl.signal,
        });
        if (res.status === 401) return await fallback('signed_out');
        if (!res.ok) return await fallback('error');
        body = await res.json();
      } catch {
        return await fallback(timedOut ? 'timeout' : 'error');
      } finally {
        clearTimeout(timer);
      }
      const parsed = PlanInterpretResponse.safeParse(body);
      if (!parsed.success) return fallback('error');
      if (parsed.data.reader === 'model') return { result: parsed.data.result, reader: 'model' };
      // The server's rule-based answer has no plan: the screen's own reader answers instead.
      const why = parsed.data.fallback;
      return fallback(why === 'timeout' || why === 'error' ? why : 'switch_off');
    },
  };
}

/** What `GET /plans/ai/status` says for this browser: signed in, and which capabilities are on. */
export interface ModelPathStatus {
  signedIn: boolean;
  capabilities: { plan_brief: boolean; plan_edit: boolean; plan_explain: boolean };
}

export const MODEL_PATH_OFF: ModelPathStatus = Object.freeze({
  signedIn: false,
  capabilities: Object.freeze({ plan_brief: false, plan_edit: false, plan_explain: false }),
});

const CAPABILITY = {
  brief: 'plan_brief',
  edit: 'plan_edit',
  explain: 'plan_explain',
} as const satisfies Record<PlanInterpretPurpose, keyof ModelPathStatus['capabilities']>;

export interface ModelPathFlags {
  /** `PLAN_STUDIO_MODEL_PATH=on`, read on the server (default off). */
  modelPath: boolean;
}

/** The interpreter for one purpose: remote only when the switch, the session and the capability agree. */
export function chooseInterpreter(
  flags: ModelPathFlags,
  status: ModelPathStatus | null,
  purpose: PlanInterpretPurpose,
  remote: Interpreter = remoteInterpreter(),
): Interpreter {
  const on =
    flags.modelPath === true &&
    status?.signedIn === true &&
    status.capabilities[CAPABILITY[purpose]] === true;
  return on ? remote : localInterpreter;
}

/** Reads the capabilities once; anything but a valid 200 reads as off (401: signed out). */
export async function readModelPathStatus(
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  timeoutMs = MODEL_PATH_TIMEOUT_MS,
): Promise<ModelPathStatus> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(AI_STATUS_URL, { credentials: 'same-origin', signal: ctrl.signal });
    if (!res.ok) return MODEL_PATH_OFF;
    const parsed = PlanAiStatus.safeParse(await res.json());
    if (!parsed.success) return { ...MODEL_PATH_OFF, signedIn: true };
    const c = parsed.data.capabilities;
    return {
      signedIn: true,
      capabilities: {
        plan_brief: c.plan_brief.enabled,
        plan_edit: c.plan_edit.enabled,
        plan_explain: c.plan_explain.enabled,
      },
    };
  } catch {
    return MODEL_PATH_OFF;
  } finally {
    clearTimeout(timer);
  }
}

export type PlanInterpreters = Readonly<Record<PlanInterpretPurpose, Interpreter>>;

export const LOCAL_INTERPRETERS: PlanInterpreters = Object.freeze({
  brief: localInterpreter,
  edit: localInterpreter,
  explain: localInterpreter,
});

/**
 * The interpreters for this page. With the switch off (everywhere today) they are the local ones
 * and no request is made; with it on, the status is read once and each purpose is chosen.
 */
export function usePlanInterpreters(modelPath: boolean): PlanInterpreters {
  const [status, setStatus] = useState<ModelPathStatus | null>(null);
  useEffect(() => {
    if (!modelPath) return;
    let live = true;
    void readModelPathStatus().then((s) => {
      if (live) setStatus(s);
    });
    return () => {
      live = false;
    };
  }, [modelPath]);
  return useMemo(() => {
    if (!modelPath || !status) return LOCAL_INTERPRETERS;
    const remote = remoteInterpreter();
    const flags = { modelPath };
    return {
      brief: chooseInterpreter(flags, status, 'brief', remote),
      edit: chooseInterpreter(flags, status, 'edit', remote),
      explain: chooseInterpreter(flags, status, 'explain', remote),
    };
  }, [modelPath, status]);
}
