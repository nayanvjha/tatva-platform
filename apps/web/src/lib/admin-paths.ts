/**
 * Where the console sends a person after sign-in, and why they were signed out (ADM-01 notices).
 * Kept free of Next.js imports so it can be unit tested and used on both sides.
 */
export type SessionEnd = 'idle' | 'absolute' | 'revoked';

const ENDS: readonly SessionEnd[] = ['idle', 'absolute', 'revoked'];

export function sessionEndFrom(value: unknown): SessionEnd | null {
  return typeof value === 'string' && (ENDS as readonly string[]).includes(value)
    ? (value as SessionEnd)
    : null;
}

/**
 * A console path to return to after sign-in. Only a same-origin absolute path is accepted (no
 * scheme, no `//host`, no backslash tricks, no control characters), and never the sign-in or
 * setup pages themselves.
 */
export function safeNext(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512) return null;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const path = value.split(/[?#]/)[0] ?? '';
  if (/^\/(login|setup|setup-2fa)(\/|$)/.test(path)) return null;
  return value;
}

/** The sign-in address with the notice to show and the route to return to. */
export function signInHref(ended: SessionEnd | null, next: string | null): string {
  const params = new URLSearchParams();
  if (ended) params.set('ended', ended);
  const back = safeNext(next);
  if (back && back !== '/') params.set('next', back);
  const query = params.toString();
  return query ? `/login?${query}` : '/login';
}
