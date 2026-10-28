import type { BrowserContext } from '@playwright/test';

/**
 * Gives the browser the cookie the stub API accepts (see stub-api.ts). `role` picks the staff
 * role; `expired:<reason>` makes every read answer 401 SESSION_EXPIRED with that reason.
 */
export async function signInStaff(
  context: BrowserContext,
  role:
    | 'super_admin'
    | 'ops'
    | 'support'
    | `expired-${'idle' | 'absolute' | 'revoked'}` = 'super_admin',
) {
  const value =
    role === 'super_admin'
      ? 'e2e-staff-session'
      : role.startsWith('expired-')
        ? `e2e-${role}`
        : `e2e-${role}-session`;
  await context.addCookies([
    {
      name: '__Host-tatva_admin',
      value,
      domain: 'admin.localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict',
    },
  ]);
}

/** A stub scenario cookie (stub-api.ts ROLES), e.g. "e2e-ops-clear-session" for Today all clear. */
export async function signInAs(context: BrowserContext, value: string) {
  await context.addCookies([
    {
      name: '__Host-tatva_admin',
      value,
      domain: 'admin.localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict',
    },
  ]);
}
