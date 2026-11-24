import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const PUBLIC = 'http://localhost:3000';
const ADMIN = 'http://admin.localhost:3000';

test.describe('host routing and headers', () => {
  test('each host serves its own surface; the other surface is a 404', async ({ request }) => {
    expect((await request.get(`${PUBLIC}/`)).status()).toBe(200);
    expect((await request.get(`${ADMIN}/`)).status()).toBe(200);
    expect((await request.get(`${PUBLIC}/console`)).status()).toBe(404);
    expect((await request.get(`${PUBLIC}/verifications`)).status()).toBe(404);
    // Signed out, every admin path goes to sign-in first; signed in, the public surface is a 404.
    const signedOut = await request.get(`${ADMIN}/site`, { maxRedirects: 0 });
    expect(signedOut.status()).toBe(307);
    expect(signedOut.headers()['location']).toBe('/login?next=%2Fsite');
  });

  test('signed in, the public surface is still a 404 on the admin host', async ({
    page,
    context,
  }) => {
    await signInStaff(context);
    expect((await page.request.get(`${ADMIN}/site`)).status()).toBe(404);
  });

  test('pages carry a nonce CSP, deny framing and stay out of search until launch', async ({
    request,
  }) => {
    const res = await request.get(`${PUBLIC}/`);
    const csp = res.headers()['content-security-policy'] ?? '';
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect((await request.get(`${ADMIN}/`)).headers()['cache-control']).toContain('no-store');
  });
});

test.describe('public surface', () => {
  test('renders the home page with one h1 and no console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    // G-04: the home records `site_section_viewed`; the test server has no API behind /api.
    await page.route('**/api/v1/events', (r) => r.fulfill({ status: 202, body: '' }));
    await page.goto(`${PUBLIC}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      // G-03: the interim home with the six choices replaced the one-sentence holding page.
      'What would you like to design today?',
    );
    await expect(page.getByRole('img', { name: 'Tatva' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('unknown paths answer 404 inside the public shell', async ({ page }) => {
    // Profile paths have their own not-available page (P8 phase 3.9, public-profile.spec.ts).
    const res = await page.goto(`${PUBLIC}/no-such-page`);
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'This page is not available' })).toBeVisible();
  });
});

test.describe('admin sign-in gate', () => {
  test('without a staff session every console path goes to sign-in', async ({ page }) => {
    for (const path of ['/', '/verifications', '/kit']) {
      await page.goto(`${ADMIN}${path}`);
      await expect(page).toHaveURL(
        path === '/' ? `${ADMIN}/login` : `${ADMIN}/login?next=${encodeURIComponent(path)}`,
      );
    }
    await expect(page.getByRole('textbox', { name: 'Work email' })).toBeVisible();
  });

  test('the setup page without a link says so', async ({ page }) => {
    await page.goto(`${ADMIN}/setup`);
    await expect(page.getByText('Setup link needed')).toBeVisible();
  });
});

test.describe('admin console shell', () => {
  test.beforeEach(async ({ context }) => signInStaff(context));

  test('lists the MVP sections; every one is built (no placeholder left, P14 7.7)', async ({
    page,
    isMobile,
  }) => {
    await page.goto(`${ADMIN}/`);
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();
    const nav = page.getByRole('navigation', { name: 'Admin' });
    for (const label of ['Today', 'Verifications', 'Reports', 'People', 'Categories', 'Areas']) {
      await expect(nav.getByRole('link', { name: new RegExp(`^${label}`) })).toBeVisible();
    }
    await nav.getByRole('link', { name: /^Reports/ }).click();
    await expect(page).toHaveURL(`${ADMIN}/reports`);
    await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
    await expect(page.getByText('Error code NOT_BUILT')).toHaveCount(0);
    // A section outside the MVP is not a placeholder either: it is the console's not-found page.
    await page.goto(`${ADMIN}/audit`);
    await expect(page.getByText('Error code NOT_BUILT')).toHaveCount(0);
  });

  test('the mobile drawer traps focus and closes on Escape', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'drawer exists below 1024 px only');
    await page.goto(`${ADMIN}/`);
    const toggle = page.getByRole('button', { name: 'Open menu' });
    await toggle.click();
    await expect(page.getByRole('link', { name: 'Today' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('share links keep their case (ARD 04A)', () => {
  test('a mixed-case token address answers without a 301', async ({ request }) => {
    const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE';
    for (const path of [`/shared/room/${token}`, `/studio/plan/shared/${token}`]) {
      const res = await request.get(`${PUBLIC}${path}`, { maxRedirects: 0 });
      expect(res.status()).not.toBe(301);
    }
    const upper = await request.get(`${PUBLIC}/Shared/Room/${token}`, { maxRedirects: 0 });
    expect(upper.status()).toBe(301);
    expect(upper.headers()['location']).toContain(`/shared/room/${token}`);
  });
});
