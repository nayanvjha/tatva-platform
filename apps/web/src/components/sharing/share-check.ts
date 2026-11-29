import { z } from 'zod';
import { publicRead } from '@/lib/public-api';

/** Tokens are `randomBytes(32).toString('base64url')`: 43 characters, case kept, `-` and `_` kept. */
export const SHARE_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * G-03: asks the API, on the server, whether a share link still opens, so a revoked, expired or
 * unknown link answers HTTP 404 with "This link is private or has expired." instead of a 200 page
 * that says so. `unknown` (the API could not be reached) lets the page load and try in the browser.
 * The token travels only in the API path; nothing here logs it.
 */
export async function shareState(
  apiPath: string,
  token: string,
): Promise<'open' | 'gone' | 'unknown'> {
  if (!SHARE_TOKEN.test(token)) return 'gone';
  const res = await publicRead(`${apiPath}/${encodeURIComponent(token)}`, z.unknown());
  if (res.kind === 'ok') return 'open';
  if (res.kind === 'gone') return 'gone';
  // A 4xx other than 404 (a malformed token, a switched-off share kind) reads as gone; a 5xx or a
  // network failure as unknown.
  return res.kind === 'failed' && res.status >= 400 && res.status < 500 ? 'gone' : 'unknown';
}
