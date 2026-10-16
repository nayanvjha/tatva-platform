import { ADMIN_SESSION_COOKIE, AdminMe, ErrorEnvelope } from '@tatva/contracts';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { sessionEndFrom, signInHref, type SessionEnd } from './admin-paths';

export interface AdminSession {
  me: AdminMe | null;
  /** Why the last session ended, when the API said so (SESSION_EXPIRED details.reason). */
  ended: SessionEnd | null;
}

/**
 * Server-side check of the staff session: forwards the admin cookie to GET /api/v1/admin/me.
 * API_INTERNAL_URL is the API as seen from the web container (http://api:4000 on the box,
 * http://127.0.0.1:4000 locally). Cached per request: the layout and the page share one lookup.
 */
export const getAdminSession = cache(async function getAdminSession(): Promise<AdminSession> {
  const token = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const base = process.env.API_INTERNAL_URL;
  if (!token || !base) return { me: null, ended: null };
  const res = await fetch(`${base}/api/v1/admin/me`, {
    headers: { cookie: `${ADMIN_SESSION_COOKIE}=${token}`, accept: 'application/json' },
    cache: 'no-store',
  });
  const body: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const env = ErrorEnvelope.safeParse(body);
    return { me: null, ended: env.success ? sessionEndFrom(env.data.error.details?.reason) : null };
  }
  const parsed = AdminMe.safeParse(body);
  return { me: parsed.success ? parsed.data : null, ended: null };
});

export async function getAdminMe(): Promise<AdminMe | null> {
  return (await getAdminSession()).me;
}

/** The address this request asked for (set by proxy.ts), to come back to after sign-in. */
export async function requestedPath(): Promise<string | null> {
  return (await headers()).get('x-tatva-path');
}

/** Sends the person to ADM-01 with the reason they were signed out and the route to return to. */
export async function signInAgain(ended: SessionEnd | null = null): Promise<never> {
  redirect(signInHref(ended, await requestedPath()));
}

/** The signed-in staff member, or ADM-01 with the notice and the return route. */
export async function requireStaff(): Promise<AdminMe> {
  const { me, ended } = await getAdminSession();
  if (!me) return signInAgain(ended);
  return me;
}
