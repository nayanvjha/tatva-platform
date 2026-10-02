import { ADMIN_SESSION_COOKIE, AdminMe } from '@tatva/contracts';
import { cookies } from 'next/headers';
import { cache } from 'react';

/**
 * Server-side check of the staff session: forwards the admin cookie to GET /api/v1/admin/me.
 * API_INTERNAL_URL is the API as seen from the web container (http://api:4000 on the box,
 * http://127.0.0.1:4000 locally). Returns null when there is no valid staff session.
 * Cached per request: the layout and the page share one lookup.
 */
export const getAdminMe = cache(async function getAdminMe(): Promise<AdminMe | null> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const base = process.env.API_INTERNAL_URL;
  if (!token || !base) return null;
  const res = await fetch(`${base}/api/v1/admin/me`, {
    headers: { cookie: `${ADMIN_SESSION_COOKIE}=${token}`, accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const parsed = AdminMe.safeParse(await res.json());
  return parsed.success ? parsed.data : null;
});
