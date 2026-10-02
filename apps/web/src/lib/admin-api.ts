import { ADMIN_SESSION_COOKIE } from '@tatva/contracts';
import { cookies } from 'next/headers';
import type { ZodType } from 'zod';

export type AdminRead<T> = { ok: true; data: T } | { ok: false; status: number };

/**
 * Server-side read from the admin API with the staff cookie forwarded (as getAdminMe).
 * Never cached: console data is always current. A failed or malformed answer is reported to
 * the page as a status so it can draw its error or permission state instead of guessing.
 */
export async function adminGet<T>(path: string, schema: ZodType<T>): Promise<AdminRead<T>> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const base = process.env.API_INTERNAL_URL;
  if (!token || !base) return { ok: false, status: 401 };
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1/admin${path}`, {
      headers: { cookie: `${ADMIN_SESSION_COOKIE}=${token}`, accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 503 };
  }
  if (!res.ok) return { ok: false, status: res.status };
  const parsed = schema.safeParse(await res.json().catch(() => undefined));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, status: 502 };
}
