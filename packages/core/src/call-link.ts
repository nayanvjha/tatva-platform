/**
 * Call-link validation (P12; CONSULT-006; 08 line 1855; 10 §5.4; UT-12), used by the API, which
 * enforces it, and by the app's entry sheet, which explains it. The link is parsed with the
 * WHATWG URL parser and never fetched. Allowed hosts come from `consult.call_link_hosts`: an
 * entry is a host, or `*.host` for its subdomains (D-P12-04). `wa.me` is never allowed.
 */

export type CallLinkRule =
  | 'not_a_url'
  | 'https_only'
  | 'userinfo'
  | 'port'
  | 'ip_literal'
  | 'trailing_dot'
  | 'too_long'
  | 'host_not_allowed';

export type CallLinkResult =
  { ok: true; url: string; host: string; hostLabel: string } | { ok: false; rule: CallLinkRule };

export const CALL_LINK_MAX_LENGTH = 500;
/**
 * The seeded `consult.call_link_hosts` (seed 001 line 24). The app uses it to explain a link
 * before sending; the API checks against the live setting and is the authority.
 */
export const DEFAULT_CALL_LINK_HOSTS: readonly string[] = [
  'meet.google.com',
  'zoom.us',
  '*.zoom.us',
];
const NEVER_ALLOWED = new Set(['wa.me']);

function hostAllowed(host: string, allowed: readonly string[]): boolean {
  if (NEVER_ALLOWED.has(host)) return false;
  return allowed.some((entry) => {
    const e = entry.toLowerCase();
    if (e.startsWith('*.')) {
      const base = e.slice(2);
      return host.endsWith(`.${base}`) && host.length > base.length + 1;
    }
    return host === e;
  });
}

/** The name the card shows for a host (P12 CallLinkCard). */
export function callLinkHostLabel(host: string): string {
  if (host === 'meet.google.com') return 'Google Meet';
  if (host === 'zoom.us' || host.endsWith('.zoom.us')) return 'Zoom';
  return host;
}

export function validateCallLink(raw: string, allowedHosts: readonly string[]): CallLinkResult {
  const input = raw.trim();
  if (input.length > CALL_LINK_MAX_LENGTH) return { ok: false, rule: 'too_long' };
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, rule: 'not_a_url' };
  }
  if (url.protocol !== 'https:') return { ok: false, rule: 'https_only' };
  if (url.username !== '' || url.password !== '') return { ok: false, rule: 'userinfo' };
  if (url.port !== '') return { ok: false, rule: 'port' };
  const host = url.hostname.toLowerCase();
  // The parser turns decimal, octal and hex forms into dotted IPv4; IPv6 keeps its brackets.
  if (host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return { ok: false, rule: 'ip_literal' };
  }
  if (host.endsWith('.')) return { ok: false, rule: 'trailing_dot' };
  if (!hostAllowed(host, allowedHosts)) return { ok: false, rule: 'host_not_allowed' };
  return { ok: true, url: url.toString(), host, hostLabel: callLinkHostLabel(host) };
}
