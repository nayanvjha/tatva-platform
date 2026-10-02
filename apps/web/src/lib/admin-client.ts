import { ErrorEnvelope, type ErrorCode } from '@tatva/contracts';
import type { ZodType } from 'zod';

export class AdminApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK' | 'UNEXPECTED_RESPONSE',
    readonly details: Record<string, unknown> = {},
    readonly requestId?: string,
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
 * the header (08 §4.1.4, D-P4-06); the API records it in the audit log.
 */
export async function adminSend<T>(
  method: 'POST' | 'PATCH',
  path: string,
  body: unknown,
  schema: ZodType<T>,
  reason?: string,
): Promise<T> {
  let res: Response;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json',
  };
  if (reason !== undefined) headers['x-action-reason'] = encodeURIComponent(reason);
  try {
    res = await fetch(`/api/v1/admin${path}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new AdminApiError('NETWORK');
  }
  const payload: unknown = res.status === 204 ? undefined : await res.json().catch(() => undefined);
  if (!res.ok) {
    const env = ErrorEnvelope.safeParse(payload);
    if (env.success)
      throw new AdminApiError(
        env.data.error.code,
        env.data.error.details,
        env.data.error.request_id,
      );
    throw new AdminApiError('UNEXPECTED_RESPONSE');
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new AdminApiError('UNEXPECTED_RESPONSE');
  return parsed.data;
}

/** The first field the API rejected, from a VALIDATION_FAILED answer. */
export function rejectedField(err: unknown): string | null {
  if (!(err instanceof AdminApiError) || err.code !== 'VALIDATION_FAILED') return null;
  const fields = err.details.fields as { field?: string }[] | undefined;
  return fields?.[0]?.field ?? (typeof err.details.field === 'string' ? err.details.field : null);
}

/** Plain-language messages for console writes (ADM-14, ADM-15). `subject` names the record. */
export function writeMessage(err: unknown, subject: string): string {
  if (!(err instanceof AdminApiError)) return `We couldn't save ${subject}. Try again.`;
  switch (err.code) {
    case 'ALREADY_EXISTS':
      return 'This slug is already used. Choose another.';
    case 'REASON_REQUIRED':
      return typeof err.details.min_length === 'number'
        ? `Give a reason of at least ${err.details.min_length} characters.`
        : 'Give a reason for this change.';
    case 'STAFF_ROLE_REQUIRED':
      return 'Requires Super admin role.';
    case 'INVALID_STATE':
      return `${subject} changed since this page opened. Refresh the page.`;
    case 'NOT_FOUND':
      return `${subject} no longer exists. Refresh the page.`;
    case 'UNAUTHENTICATED':
    case 'SESSION_EXPIRED':
      return 'Your session has ended. Sign in again; this change was not saved.';
    case 'CSRF_REJECTED':
      return 'This page must be opened on the Tatva operations address.';
    case 'NETWORK':
      return 'Tatva cannot be reached. Check your connection. Nothing was saved.';
    case 'VALIDATION_FAILED':
      return 'Check the fields and try again.';
    default:
      return `We couldn't save ${subject}. Try again. (Code: ${err.code})`;
  }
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

/** Plain-language messages for staff sign-in failures (06 §12.37). */
export function adminMessage(err: unknown): string {
  if (!(err instanceof AdminApiError)) return 'We could not complete this. Try again.';
  const s =
    typeof err.details.retry_after_s === 'number'
      ? Math.ceil(err.details.retry_after_s / 60)
      : null;
  switch (err.code) {
    case 'INVALID_CREDENTIALS':
      return 'Email or password is incorrect.';
    case 'STAFF_LOCKED':
      return `Too many failed attempts. The account is locked for ${s ?? 15} minutes.`;
    case 'TOTP_INVALID':
      return `That code is not right.${typeof err.details.attempts_left === 'number' ? ` ${err.details.attempts_left} tries left.` : ''}`;
    case 'CHALLENGE_EXPIRED':
      return 'This sign-in has expired. Start again with your email and password.';
    case 'INVITE_INVALID':
      return 'This setup link has expired or was already used. Ask a super admin for a new one.';
    case 'VALIDATION_FAILED':
      return (err.details.fields as { rule?: string }[] | undefined)?.some(
        (f) => f.rule === 'password_policy' || f.rule === 'too_small',
      )
        ? 'Choose a longer, less common password: at least 12 characters, not based on your email.'
        : 'Check the fields and try again.';
    case 'RATE_LIMITED':
      return 'Too many attempts from this network. Try again later.';
    case 'CSRF_REJECTED':
      return 'This page must be opened on the Tatva operations address.';
    case 'NETWORK':
      return 'Tatva cannot be reached. Check your connection.';
    default:
      return `We could not complete this. Try again. (Code: ${err.code})`;
  }
}

const CHALLENGE_KEY = 'tatva.admin.challenge';

/** The sign-in challenge lives only in this tab, only for its 5 minutes. */
export const challengeStore = {
  set(id: string) {
    sessionStorage.setItem(CHALLENGE_KEY, id);
  },
  get(): string | null {
    try {
      return sessionStorage.getItem(CHALLENGE_KEY);
    } catch {
      return null;
    }
  },
  clear() {
    sessionStorage.removeItem(CHALLENGE_KEY);
  },
};
