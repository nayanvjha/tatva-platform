import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/**
 * The visitor's IP for per-IP limits (DISCOVERY-018 rule 3, D-P8-24). When the web app renders a
 * public page on the server, the API sees the web server's address; the web app therefore sends
 * the visitor's address in `X-Tatva-Client-IP` with `X-Tatva-Forward-Sig`, an HMAC-SHA256 of
 * `{ip}|{minute}` under the shared `WEB_FORWARD_SECRET`. The API trusts the header only when the
 * signature matches the current or the previous minute; otherwise it uses `req.ip`.
 */
export const CLIENT_IP_HEADER = 'x-tatva-client-ip';
export const FORWARD_SIG_HEADER = 'x-tatva-forward-sig';

const IP_SHAPE = /^[0-9a-fA-F:.]{2,45}$/;

export function forwardSignature(secret: Buffer, ip: string, minute: number): string {
  return createHmac('sha256', secret).update(`${ip}|${minute}`).digest('base64url');
}

/** The minute number the signature covers (Unix minutes). */
export const minuteOf = (ms: number) => Math.floor(ms / 60_000);

export function clientIp(req: Request, secret: Buffer | null, now = Date.now()): string {
  const fallback = req.ip ?? 'unknown';
  if (!secret) return fallback;
  const ip = req.get(CLIENT_IP_HEADER);
  const sig = req.get(FORWARD_SIG_HEADER);
  if (!ip || !sig || !IP_SHAPE.test(ip)) return fallback;
  const given = Buffer.from(sig, 'base64url');
  const minute = minuteOf(now);
  for (const m of [minute, minute - 1]) {
    const expected = Buffer.from(forwardSignature(secret, ip, m), 'base64url');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return ip;
  }
  return fallback;
}
