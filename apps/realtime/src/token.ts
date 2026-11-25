import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * G-16: signed tokens shared with the API (the same lines live in
 * `apps/api/src/modules/canvas-documents/realtime-token.ts`; the service has no other API code). A token is
 * `base64url(json).base64url(hmac-sha256(secret, base64url(json)))`; the secret is 32 bytes from
 * REALTIME_SECRET and never leaves the servers.
 */
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signToken(secret: string, payload: object): string {
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(createHmac('sha256', Buffer.from(secret, 'base64')).update(body).digest())}`;
}

/** The payload if the signature is right and `exp` (unix seconds) is in the future; else null. */
export function verifyToken(
  secret: string,
  token: string,
  nowS = Math.floor(Date.now() / 1000),
): Record<string, unknown> | null {
  const [body, sig] = token.split('.');
  if (!body || !sig || token.length > 2048) return null;
  const want = createHmac('sha256', Buffer.from(secret, 'base64')).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    return typeof p.exp === 'number' && p.exp > nowS ? p : null;
  } catch {
    return null;
  }
}
