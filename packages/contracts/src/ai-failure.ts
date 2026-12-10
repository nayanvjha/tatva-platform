/**
 * MVP-T46: the one table from a server answer to an honest Tatva AI failure message, shared by every
 * Tatva AI capability on the phone and the web. Each surface keeps its own panel (phone
 * `AIStatePanel`, web `StatePanel`); this only decides which state a failure is, so the two
 * surfaces can never disagree.
 *
 * - `limit_reached`: the member's monthly uses are used (429 `AI_LIMIT_REACHED`, `details.reset_at`).
 * - `paused`: 503 `AI_DISABLED` `paused` or `capability_paused`, or no reason. The Tatva-wide monthly
 *   spend cap (D-SB-06) and the kill switch give the same answer today, so the words must be true
 *   for both (a separate server reason for the cap is a recorded follow-up).
 * - `refused`: a policy block (422 `AI_POLICY_BLOCKED`, run `POLICY_BLOCKED`).
 * - `timed_out`: run `TIMED_OUT`, or `STALE_RUN` (stopped after it stopped moving).
 * - `provider_down`: the outside service failed (run `PROVIDER_UNAVAILABLE`, `PROVIDER_RATE_LIMITED`;
 *   `AI_DISABLED` `provider_unavailable` or `unavailable`).
 * - `not_set_up`: no adapter, no route, or the capability is off.
 *
 * Anything else (consent, validation, network, an unknown code) returns null: the screen keeps its
 * own words.
 */

export const AI_FAILURE_KINDS = [
  'limit_reached',
  'paused',
  'refused',
  'timed_out',
  'provider_down',
  'not_set_up',
] as const;
export type AiFailureKind = (typeof AI_FAILURE_KINDS)[number];

export type AiFailure =
  | { kind: 'limit_reached'; resetAt: string | null }
  | { kind: Exclude<AiFailureKind, 'limit_reached'> };

/** MVP-T46 (PROPOSED): the outside service did not answer or refused to take more requests. */
export const PROVIDER_DOWN_TITLE = "Tatva AI can't be reached right now";
export const PROVIDER_DOWN_TEXT = 'Your choices are kept. Try again in a few minutes.';
/**
 * MVP-T46 (PROPOSED): the paused body. True for the kill switch and for the monthly spend cap alike,
 * so it no longer says "while we fix a problem".
 */
export const AI_PAUSED_TEXT = 'Your work is safe. Try again later.';

const PAUSED_REASONS = new Set(['paused', 'capability_paused']);
const PROVIDER_REASONS = new Set(['provider_unavailable', 'unavailable']);
const NOT_SET_UP_REASONS = new Set(['not_set_up', 'no_adapter', 'capability_off', 'switch_off']);

/** An HTTP error answer (`{ code, details }`, any status) as a Tatva AI failure, or null. */
export function aiFailureOfError(err: {
  status?: number;
  code: string;
  details?: Record<string, unknown> | null;
}): AiFailure | null {
  const details = err.details ?? {};
  switch (err.code) {
    case 'AI_LIMIT_REACHED': {
      const at = details.reset_at;
      return { kind: 'limit_reached', resetAt: typeof at === 'string' ? at : null };
    }
    case 'AI_POLICY_BLOCKED':
      return { kind: 'refused' };
    case 'AI_DISABLED': {
      const reason = typeof details.reason === 'string' ? details.reason : null;
      if (reason === null || PAUSED_REASONS.has(reason)) return { kind: 'paused' };
      if (PROVIDER_REASONS.has(reason)) return { kind: 'provider_down' };
      if (NOT_SET_UP_REASONS.has(reason)) return { kind: 'not_set_up' };
      // An unknown reason: say paused, which promises nothing that may be untrue.
      return { kind: 'paused' };
    }
    default:
      return null;
  }
}

/** A finished run's `error_code` as a Tatva AI failure kind, or null for the screen's own words. */
export function aiFailureOfRun(code: string | null | undefined): AiFailureKind | null {
  switch (code) {
    case 'TIMED_OUT':
    case 'STALE_RUN':
      return 'timed_out';
    case 'POLICY_BLOCKED':
      return 'refused';
    case 'PROVIDER_UNAVAILABLE':
    case 'PROVIDER_RATE_LIMITED':
      return 'provider_down';
    case 'NO_ADAPTER':
      return 'not_set_up';
    default:
      return null;
  }
}
