import { expect, test } from '@playwright/test';
import { apiError, routeOps } from './operations-routes';
import { signInAs, signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const IDLE =
  "You'll be signed out in 2 minutes. Move the pointer or press a key to stay signed in.";
const OFFLINE = "You're offline. Actions are disabled until you reconnect.";
const MAINT = 'Maintenance mode is on. App users see the maintenance screen.';
const far = () => ({
  id: '00000000-0000-4000-8000-000000000e2e',
  name: 'Meera Nair',
  email: 'e2e@tatva.local',
  role: 'ops',
  status: 'active',
  totp_enrolled: true,
  session_expires_at: '2099-01-01T00:00:00.000Z',
  idle_expires_at: '2099-01-01T00:00:00.000Z',
  active_grants: [],
});

// Console-wide states (admin shell 38.3 and 31.6; P14 7.7) on the P14 pages.
test.describe('Console-wide states', () => {
  test.skip(({ isMobile }) => isMobile, 'Console states are drawn at 1280');
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

  test('Idle warning: a non-modal banner two minutes before; activity keeps the session', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'e2e-ops-idle-session');
    const calls = await routeOps(page, (c) =>
      c.method === 'GET' && c.path === '/me' ? { status: 200, body: far() } : null,
    );
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByText(IDLE)).toBeVisible();
    // Non-modal: the page behind still works.
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.mouse.move(400, 400);
    await expect(page.getByText(IDLE)).toBeHidden();
    expect(calls.some((c) => c.path === '/me')).toBe(true);
  });

  test('Idle expiry: the console goes to ADM-01 with the idle notice and the route to return to', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'e2e-ops-idle-session');
    await routeOps(page, (c) =>
      c.method === 'GET' && c.path === '/me'
        ? { status: 401, body: apiError('SESSION_EXPIRED', { reason: 'idle' }) }
        : null,
    );
    await page.goto(`${ADMIN}/people`);
    await expect(page.getByText(IDLE)).toBeVisible();
    await page.keyboard.press('Shift');
    await expect(page).toHaveURL(`${ADMIN}/login?ended=idle&next=%2Fpeople`);
  });

  test('Session expired on a P14 page returns there after sign-in (ADM-01 notice)', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'expired-idle');
    await page.goto(`${ADMIN}/reports?filter=held_images`);
    await expect(page).toHaveURL(
      `${ADMIN}/login?ended=idle&next=%2Freports%3Ffilter%3Dheld_images`,
    );
    await expect(
      page.getByText(
        'You were signed out after 30 minutes without activity. Sign in again to continue.',
      ),
    ).toBeVisible();
  });

  test('Offline banner on every P14 page, and gone when back online', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    for (const path of ['/', '/people', '/reports']) {
      await page.goto(`${ADMIN}${path}`);
      await context.setOffline(true);
      await expect(page.getByText(OFFLINE)).toBeVisible();
      await context.setOffline(false);
      await expect(page.getByText(OFFLINE)).toBeHidden();
    }
  });

  test('Maintenance banner on every P14 page; only Super admin gets the link', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'e2e-super-maint-session');
    for (const path of ['/people', '/reports', '/verifications']) {
      await page.goto(`${ADMIN}${path}`);
      await expect(page.getByText(MAINT)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Turn off on Today' })).toBeVisible();
    }
  });

  test('No placeholder is reachable: a section outside the MVP is not available', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    // G-25 built /audit (super admin only); the rest are still outside the MVP.
    for (const path of ['/data-requests', '/settings', '/staff']) {
      await page.goto(`${ADMIN}${path}`);
      await expect(page.getByText("This page isn't available.")).toBeVisible();
      await expect(page.getByText('Error code NOT_BUILT')).toHaveCount(0);
    }
  });
});
