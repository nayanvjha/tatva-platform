import { ADMIN_SESSION_COOKIE, ErrorEnvelope } from '@tatva/contracts';
import { cookies } from 'next/headers';
import type { ZodType } from 'zod';
import { sessionEndFrom, type SessionEnd } from './admin-paths';

export type AdminRead<T> =
  { ok: true; data: T } | { ok: false; status: number; ended?: SessionEnd | null };

/**
 * Server-side read from the admin API with the staff cookie forwarded (as getAdminSession).
 * Never cached: console data is always current. A failed or malformed answer is reported to
 * the page as a status so it can draw its error or permission state instead of guessing.
 */
export async function adminGet<T>(path: string, schema: ZodType<T>): Promise<AdminRead<T>> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const base = process.env.API_INTERNAL_URL;
  if (!token || !base) return { ok: false, status: 401, ended: null };
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1/admin${path}`, {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${token}`, accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 503 };
  }
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const env = ErrorEnvelope.safeParse(body);
    return {
      ok: false,
      status: res.status,
      ended: env.success ? sessionEndFrom(env.data.error.details?.reason) : null,
    };
  }
  const parsed = schema.safeParse(body);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, status: 502 };
}

/** A public read the console needs before sign-in (GET /app/status for the maintenance banner). */
export async function publicGet<T>(path: string, schema: ZodType<T>): Promise<T | null> {
  const base = process.env.API_INTERNAL_URL;
  if (!base) return null;
  try {
    const res = await fetch(`${base}/api/v1${path}`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const parsed = schema.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
