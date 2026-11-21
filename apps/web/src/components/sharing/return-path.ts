/**
 * EC-018 (003a gap, D-EC-1801): where the general web sign-in page sends the person afterwards.
 * Only a path on this same site: it must start with one "/", hold no backslash, space or control
 * character, no scheme, and never point at the staff console or the API. Anything else goes home.
 */
export const SIGN_IN_PATH = '/sign-in';

export function safeReturnPath(next: string | string[] | undefined, fallback = '/'): string {
  const v = Array.isArray(next) ? next[0] : next;
  if (!v || v.length > 500) return fallback;
  if (!v.startsWith('/') || v.startsWith('//')) return fallback;
  // Backslashes, whitespace and control characters can turn a path into another site in some browsers.
  if (/[\\\s]/.test(v) || [...v].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f))
    return fallback;
  if (/^\/[^/?#]*:/.test(v) || v.includes('://')) return fallback;
  const lower = v.toLowerCase();
  if (lower === SIGN_IN_PATH || lower.startsWith(`${SIGN_IN_PATH}?`)) return fallback;
  for (const blocked of ['/console', '/api', '/_next'])
    if (lower === blocked || lower.startsWith(`${blocked}/`) || lower.startsWith(`${blocked}?`))
      return fallback;
  return v;
}

/** The sign-in link for a page that needs it, coming back to `here` afterwards. */
export function signInHref(here: string): string {
  const back = safeReturnPath(here, '');
  return back ? `${SIGN_IN_PATH}?next=${encodeURIComponent(back)}` : SIGN_IN_PATH;
}
