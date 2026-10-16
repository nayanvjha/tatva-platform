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
