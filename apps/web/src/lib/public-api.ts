import { createHmac } from 'node:crypto';
import { CanonicalSlug } from '@tatva/contracts';
import { headers } from 'next/headers';
import type { ZodType } from 'zod';

/**
 * Server-side reads of the public API for the public host (WEB-PROFILE, the project page,
 * sitemaps). The visitor's address travels in `X-Tatva-Client-IP` with an HMAC under
 * `WEB_FORWARD_SECRET` so per-IP limits apply to the visitor, not this server (D-P8-24). Never
 * cached: a profile that stops being public answers 404 on the next request (SEO-009).
 */
export type PublicRead<T> =
  | { kind: 'ok'; data: T }
  /** 301 from a previous slug (D-P8-18): the current slug. */
  | { kind: 'moved'; slug: string }
  /** 404: the same for every cause (PROFILE-017). */
  | { kind: 'gone' }
  | { kind: 'failed'; status: number };

const CLIENT_IP_HEADER = 'x-tatva-client-ip';
const FORWARD_SIG_HEADER = 'x-tatva-forward-sig';

/** HMAC-SHA256 of `{ip}|{minute}`, base64url: the API's `forwardSignature` (client-ip.ts). */
export function forwardSignature(secret: Buffer, ip: string, minute: number): string {
  return createHmac('sha256', secret).update(`${ip}|${minute}`).digest('base64url');
}

/** The first address in X-Forwarded-For (the platform's proxy), else X-Real-IP. */
export function visitorIp(h: Headers): string | null {
  const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = forwarded || h.get('x-real-ip')?.trim() || null;
  return ip && /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null;
}

async function forwardHeaders(): Promise<Record<string, string>> {
  const raw = process.env.WEB_FORWARD_SECRET;
  if (!raw) return {};
  const ip = visitorIp(await headers());
  if (!ip) return {};
  const minute = Math.floor(Date.now() / 60_000);
  return {
    [CLIENT_IP_HEADER]: ip,
    [FORWARD_SIG_HEADER]: forwardSignature(Buffer.from(raw, 'base64'), ip, minute),
  };
}

export async function publicRead<T>(path: string, schema: ZodType<T>): Promise<PublicRead<T>> {
  const base = process.env.API_INTERNAL_URL;
  if (!base) return { kind: 'failed', status: 503 };
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      headers: { accept: 'application/json', ...(await forwardHeaders()) },
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return { kind: 'failed', status: 503 };
  }
  const body: unknown = await res.json().catch(() => undefined);
  if (res.status === 301) {
    const moved = CanonicalSlug.safeParse(body);
    return moved.success ? { kind: 'moved', slug: moved.data.canonical_slug } : { kind: 'gone' };
  }
  if (res.status === 404) return { kind: 'gone' };
  if (!res.ok) return { kind: 'failed', status: res.status };
  const parsed = schema.safeParse(body);
  return parsed.success ? { kind: 'ok', data: parsed.data } : { kind: 'failed', status: 502 };
}

/**
 * G-04: a server-side public POST for the search routes whose text travels only in the body
 * (MVP-D-077: `POST /studio/search`, `POST /professionals/search`). No Origin header is sent (it
 * is a server call), so the API's browser origin check does not apply. Never cached.
 */
export async function publicPost<T>(
  path: string,
  body: unknown,
  schema: ZodType<T>,
): Promise<PublicRead<T>> {
  const base = process.env.API_INTERNAL_URL;
  if (!base) return { kind: 'failed', status: 503 };
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(await forwardHeaders()),
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return { kind: 'failed', status: 503 };
  }
  if (res.status === 404) return { kind: 'gone' };
  if (!res.ok) return { kind: 'failed', status: res.status };
  const parsed = schema.safeParse(await res.json().catch(() => undefined));
  return parsed.success ? { kind: 'ok', data: parsed.data } : { kind: 'failed', status: 502 };
}

/** The public host's own origin, for canonical URLs, `og:url` and sitemaps (SEO-005). */
export function publicOrigin(env: Record<string, string | undefined> = process.env): string {
  const set = env.PUBLIC_WEB_URL?.replace(/\/+$/, '');
  if (set) return set;
  const host = (env.PUBLIC_HOST ?? 'localhost').split(',')[0]!.trim();
  const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
  return `${deployed ? 'https' : 'http'}://${host}`;
}

export { imagePath } from './public-paths';

/** Store links: hidden while no app is listed (D-P8-79). */
export function storeLinks(env: Record<string, string | undefined> = process.env) {
  return { appStore: env.APP_STORE_URL || null, googlePlay: env.PLAY_STORE_URL || null };
}
