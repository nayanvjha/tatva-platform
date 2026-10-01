import type { BrowserContext } from '@playwright/test';

/** Gives the browser the cookie the stub API accepts (see stub-api.ts). */
export async function signInStaff(context: BrowserContext) {
  await context.addCookies([
    {
      name: '__Host-tatva_admin',
      value: 'e2e-staff-session',
      domain: 'admin.localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Strict',
    },
  ]);
}
