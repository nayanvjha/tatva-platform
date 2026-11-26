import { ErrorEnvelope, type ErrorCode } from '@tatva/contracts';
import type { ZodType } from 'zod';
import { safeNext, sessionEndFrom, signInHref } from './admin-paths';

export class AdminApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK' | 'UNEXPECTED_RESPONSE',
    readonly details: Record<string, unknown> = {},
    readonly requestId?: string,
    readonly status?: number,
  ) {
    super(code);
  }
}

/** Browser calls to the admin API on the same origin (the cookie travels; CORS stays off). */
export function adminPost<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return adminSend('POST', path, body, schema);
}

/**
 * A staff write. `reason` travels in `X-Action-Reason`, URL-encoded so any language survives
 * the header (08 §4.1.4, D-P4-06); the API records it in the audit log. When the staff session
 * has ended, the console is replaced by ADM-01 with the reason and the route to return to.
 */
export async function adminSend<T>(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  body: unknown,
  schema: ZodType<T>,
  reason?: string,
  options: { accessReason?: string; idempotencyKey?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
  };
  if (reason !== undefined) headers['x-action-reason'] = encodeURIComponent(reason);
  if (options.accessReason !== undefined) {
    headers['x-access-reason'] = encodeURIComponent(options.accessReason);
  }
  // G-24: a staff grant carries one key per press, so a repeated request is written once.
  if (options.idempotencyKey !== undefined) headers['idempotency-key'] = options.idempotencyKey;
  return adminFetch(method, path, headers, JSON.stringify(body ?? {}), schema);
}

/**
 * A browser read from the admin API. `accessReason` travels in `X-Access-Reason` for the
 * private reads that are audited with it (the ADM-24 case, a document photo; 08 §4.4.3).
 */
export function adminRead<T>(
  path: string,
  schema: ZodType<T>,
  options: { accessReason?: string; actionReason?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.accessReason !== undefined) {
    headers['x-access-reason'] = encodeURIComponent(options.accessReason);
  }
  // G-25: the audit log read is itself audited with a reason (`X-Action-Reason`).
  if (options.actionReason !== undefined) {
    headers['x-action-reason'] = encodeURIComponent(options.actionReason);
  }
  return adminFetch('GET', path, headers, undefined, schema);
}

async function adminFetch<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  path: string,
  headers: Record<string, string>,
  body: string | undefined,
  schema: ZodType<T>,
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/admin${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      ...(body === undefined ? {} : { body }),
    });
  } catch {
    throw new AdminApiError('NETWORK');
  }
  const payload: unknown = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    const env = ErrorEnvelope.safeParse(payload);
    if (!env.success) throw new AdminApiError('UNEXPECTED_RESPONSE', {}, undefined, res.status);
    const err = new AdminApiError(
      env.data.error.code,
      env.data.error.details,
      env.data.error.request_id,
      res.status,
    );
    if (!path.startsWith('/auth/')) leaveIfSignedOut(err);
    throw err;
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new AdminApiError('UNEXPECTED_RESPONSE', {}, undefined, res.status);
  return parsed.data;
}

type SignedOutHandler = (href: string) => void;
let signedOutHandler: SignedOutHandler | null = null;

/**
 * A page that keeps work in progress (ADM-24) can take over the session-ended moment: it saves
 * its draft and shows "Sign in again to continue" instead of leaving at once. Returns the undo.
 */
export function onSignedOut(handler: SignedOutHandler): () => void {
  signedOutHandler = handler;
  return () => {
    if (signedOutHandler === handler) signedOutHandler = null;
  };
}

/** A console call found the session over: ADM-01 with the notice, then back here. */
function leaveIfSignedOut(err: AdminApiError) {
  if (err.code !== 'SESSION_EXPIRED' && err.code !== 'UNAUTHENTICATED') return;
  if (typeof window === 'undefined') return;
  const here = `${window.location.pathname}${window.location.search}`;
  const href = signInHref(sessionEndFrom(err.details.reason), safeNext(here));
  if (signedOutHandler) signedOutHandler(href);
  else window.location.assign(href);
}

/** The session ended (the caller has already been sent to, or offered, ADM-01). */
export function isSignedOut(err: unknown): boolean {
  return (
    err instanceof AdminApiError &&
    (err.code === 'SESSION_EXPIRED' || err.code === 'UNAUTHENTICATED')
  );
}

/** The first field the API rejected, from a VALIDATION_FAILED answer. */
export function rejectedField(err: unknown): string | null {
  if (!(err instanceof AdminApiError) || err.code !== 'VALIDATION_FAILED') return null;
  const fields = err.details.fields as { field?: string; path?: string }[] | undefined;
  const first = fields?.[0];
  return (
    first?.field ??
    first?.path ??
    (typeof err.details.field === 'string' ? err.details.field : null)
  );
}

/** The console's one line for a write that failed (admin shell, ADM-14 "Save failed"). */
export const SAVE_FAILED = "We couldn't save this change. Nothing was changed. Try again.";
/** The console offline line, also shown inside an open dialog (admin shell 38.3). */
export const OFFLINE_LINE = "You're offline. Actions are disabled until you reconnect.";

/** Message for a failed console write shown inside its dialog. */
export function writeError(err: unknown): string {
  if (err instanceof AdminApiError && err.code === 'NETWORK') {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return OFFLINE_LINE;
  }
  return SAVE_FAILED;
}

/** Someone else saved first (409 INVALID_STATE with reason "changed"). */
export function changedSince(err: unknown): { by: string | null; at: string } | null {
  if (!(err instanceof AdminApiError) || err.code !== 'INVALID_STATE') return null;
  if (err.details.reason !== 'changed' || typeof err.details.changed_at !== 'string') return null;
  return {
    by: typeof err.details.changed_by === 'string' ? err.details.changed_by : null,
    at: err.details.changed_at,
  };
}

/** Lower-case words joined by hyphens, as the API's slug rule. */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Minutes and seconds in tabular form, as the lock countdown shows it ("14:32"). */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function retryAfter(err: AdminApiError): number | null {
  return typeof err.details.retry_after_s === 'number' ? err.details.retry_after_s : null;
}

/** "10 minutes", "1 minute": whole minutes, rounded up, at least one. */
export function minutesText(seconds: number | null, fallback = 10): string {
  const m = seconds === null ? fallback : Math.max(1, Math.ceil(seconds / 60));
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export type SignInProblem =
  | { kind: 'credentials'; text: string }
  | { kind: 'locked'; until: number }
  | { kind: 'rate'; text: string; until: number }
  | { kind: 'server'; text: string }
  | { kind: 'network'; text: string };

/** ADM-01 notices for a failed sign-in, as the admin shell sheet words them. */
export function signInProblem(err: unknown, now = Date.now()): SignInProblem {
  if (err instanceof AdminApiError) {
    switch (err.code) {
      case 'INVALID_CREDENTIALS':
      case 'VALIDATION_FAILED':
        return { kind: 'credentials', text: 'Email or password is incorrect.' };
      case 'STAFF_LOCKED':
        return { kind: 'locked', until: now + (retryAfter(err) ?? 15 * 60) * 1000 };
      case 'RATE_LIMITED':
        return {
          kind: 'rate',
          text: `Too many sign-in attempts from this network. Try again in ${minutesText(retryAfter(err))}.`,
          until: now + (retryAfter(err) ?? 10 * 60) * 1000,
        };
      case 'NETWORK':
        return {
          kind: 'network',
          text: "We couldn't reach Tatva. Check your connection and try again.",
        };
      default:
        // Server faults and anything unexpected read the same: the person can only try again.
        break;
    }
  }
  return {
    kind: 'server',
    text: "We couldn't sign you in because of a problem on our side. Try again in a minute.",
  };
}

/** ADM-23: the wrong-code line, the same in verify and enrol. */
export const WRONG_CODE =
  "That code didn't match. Check the time on your phone is set automatically and enter the newest code.";

export type CodeProblem =
  | { kind: 'wrong' }
  | { kind: 'expired' }
  | { kind: 'locked'; until: number }
  | { kind: 'rate'; text: string; until: number }
  | { kind: 'failed' };

/** ADM-23 outcomes for a refused or failed code. */
export function codeProblem(err: unknown, now = Date.now()): CodeProblem {
  if (err instanceof AdminApiError) {
    switch (err.code) {
      case 'TOTP_INVALID':
      case 'VALIDATION_FAILED':
        return { kind: 'wrong' };
      case 'CHALLENGE_EXPIRED':
      case 'TOTP_ENROLMENT_REQUIRED':
        return { kind: 'expired' };
      case 'STAFF_LOCKED':
        return { kind: 'locked', until: now + (retryAfter(err) ?? 15 * 60) * 1000 };
      case 'RATE_LIMITED':
        return {
          kind: 'rate',
          text: `Too many attempts. Try again in ${minutesText(retryAfter(err))}.`,
          until: now + (retryAfter(err) ?? 10 * 60) * 1000,
        };
      default:
        return { kind: 'failed' };
    }
  }
  return { kind: 'failed' };
}

/** The invite password step (setup link), before the two designed ADM-23 steps. */
export function setupMessage(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'INVITE_INVALID')
      return 'This setup link has expired or was already used. Ask a super admin for a new one.';
    if (err.code === 'VALIDATION_FAILED')
      return 'Choose a longer, less common password: at least 12 characters, not based on your email.';
    if (err.code === 'RATE_LIMITED')
      return `Too many attempts. Try again in ${minutesText(retryAfter(err))}.`;
    if (err.code === 'NETWORK')
      return "We couldn't reach Tatva. Check your connection and try again.";
  }
  return "We couldn't save your password because of a problem on our side. Try again in a minute.";
}

const CHALLENGE_KEY = 'tatva.admin.challenge';
const NEXT_KEY = 'tatva.admin.next';

/** The sign-in challenge lives only in this tab, only for its 5 minutes, with the route to return to. */
export const challengeStore = {
  set(id: string, next?: string | null) {
    try {
      sessionStorage.setItem(CHALLENGE_KEY, id);
      const back = safeNext(next);
      if (back) sessionStorage.setItem(NEXT_KEY, back);
      else sessionStorage.removeItem(NEXT_KEY);
    } catch {
      // Storage refused (private mode): the code step then asks to sign in again.
    }
  },
  get(): string | null {
    try {
      return sessionStorage.getItem(CHALLENGE_KEY);
    } catch {
      return null;
    }
  },
  /** Where to go once the code is accepted: the requested route, else Today. */
  next(): string {
    try {
      return safeNext(sessionStorage.getItem(NEXT_KEY)) ?? '/';
    } catch {
      return '/';
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(CHALLENGE_KEY);
      sessionStorage.removeItem(NEXT_KEY);
    } catch {
      // Nothing stored.
    }
  },
};
