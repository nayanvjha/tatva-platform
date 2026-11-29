import {
  ConsentResult,
  LegalNoticeList,
  Me,
  MemberSessionList,
  OtpRequestAccepted,
  WebSignInResult,
  WebSignInStatus,
} from '@tatva/contracts';
import { memberFetch, type MemberResult } from '@/lib/member-api';

/**
 * DS-008 (BF-081): the browser side of web sign-in for the Plan Studio. The page offers account
 * saving only when the web switch is on here and the API says web sign-in is on
 * (`GET /auth/web/status`); otherwise everything stays on this device, as before.
 */
export type MemberState =
  | { kind: 'loading' }
  /** Web sign-in is off here (or the API cannot be reached): device only, no account offer. */
  | { kind: 'unavailable' }
  | { kind: 'signed_out' }
  | { kind: 'signed_in'; me: Me };

type Fetcher = typeof fetch;

export async function readMember(fetcher?: Fetcher): Promise<MemberState> {
  const status = await memberFetch('/auth/web/status', WebSignInStatus, {}, fetcher);
  if (!status.ok || !status.data.enabled) return { kind: 'unavailable' };
  const me = await memberFetch('/me', Me, {}, fetcher);
  if (me.ok) return { kind: 'signed_in', me: me.data };
  return me.status === 401 ? { kind: 'signed_out' } : { kind: 'unavailable' };
}

/** "+91" is shown beside the field; the server reads ten digits starting 6 to 9. */
export function phoneFromInput(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const n = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(n) ? `+91${n}` : null;
}

export const requestCode = (phone: string, fetcher?: Fetcher) =>
  memberFetch(
    '/auth/otp/request',
    OtpRequestAccepted,
    { method: 'POST', body: { phone } },
    fetcher,
  );

export const verifyCode = (phone: string, code: string, fetcher?: Fetcher) =>
  memberFetch(
    '/auth/web/verify',
    WebSignInResult,
    { method: 'POST', body: { phone, code } },
    fetcher,
  );

/** Records the current notices with the same notice ids and purposes as the phone app. */
export async function giveConsent(fetcher?: Fetcher): Promise<MemberResult<unknown>> {
  const notices = await memberFetch('/legal/notices/current', LegalNoticeList, {}, fetcher);
  if (!notices.ok) return notices;
  return memberFetch(
    '/me/consents',
    ConsentResult,
    {
      method: 'POST',
      // W0.07: the API refuses a consent without a key (400 IDEMPOTENCY_KEY_REQUIRED); the stub did
      // not, so a new number could not finish web sign-in. The real-API sign-in flow found it.
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: {
        action: 'given',
        consents: notices.data.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
      },
    },
    fetcher,
  );
}

export const currentNotices = (fetcher?: Fetcher) =>
  memberFetch('/legal/notices/current', LegalNoticeList, {}, fetcher);

export const listSessions = (fetcher?: Fetcher) =>
  memberFetch('/auth/sessions', MemberSessionList, {}, fetcher);

export const revokeSession = (id: string, fetcher?: Fetcher) =>
  memberFetch(`/auth/sessions/${id}`, null, { method: 'DELETE' }, fetcher);

export const signOut = (fetcher?: Fetcher) =>
  memberFetch('/auth/web/logout', null, { method: 'POST' }, fetcher);

export const signOutEverywhere = (fetcher?: Fetcher) =>
  memberFetch('/auth/logout-all', null, { method: 'POST' }, fetcher);

/** DS-008 section 12 words for sign-in errors, by error code. */
export function signInError(r: Extract<MemberResult<unknown>, { ok: false }>): string {
  if (r.status === 0) return 'We could not reach Tatva. Check your connection and try again.';
  switch (r.code) {
    case 'OTP_INVALID':
      return 'That code is not right. Check the text message and try again.';
    case 'OTP_EXPIRED':
      return 'That code has expired. Ask for a new code.';
    case 'OTP_LOCKED':
      return 'Too many wrong codes. Wait 15 minutes and ask for a new code.';
    case 'RATE_LIMITED':
      return 'Too many requests. Wait 30 seconds and ask for a new code.';
    case 'SERVICE_UNAVAILABLE':
      return 'Text messages are not available right now. Try again later.';
    case 'CSRF_REJECTED':
      return 'This page was open too long. Reload it and try again.';
    case 'NOT_FOUND':
      return 'Signing in on the web is not available yet.';
    case 'VALIDATION_FAILED':
      return 'Enter a 10 digit mobile number.';
    default:
      return 'Something went wrong. Try again.';
  }
}
