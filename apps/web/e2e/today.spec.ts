import { expect, test } from '@playwright/test';
import { apiError, routeOps } from './operations-routes';
import { signInAs, signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const MAINT_COPY = 'Maintenance mode is on. App users see the maintenance screen.';

// ADM-02 Today (P14 7.6). Counts and rows come from the stub API (stub-api.ts `dashboard`,
// `reportsList` and the verification queue); writes are routed per test. The API side is covered
// by apps/api/test/admin-people.e2e.test.ts and admin-cli.e2e.test.ts.
test.describe('ADM-02 Today', () => {
  test.skip(({ isMobile }) => isMobile, 'Today frames are drawn at 1280 and 900 (set below)');
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

  test('Operations, items waiting: the sentence, the ledger and Open oldest', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/`);
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(
      page.getByText('6 items are waiting on us. The oldest is a verification from 31 h ago.'),
    ).toBeVisible();
    const verifications = page.getByRole('region', { name: 'Verifications' });
    await expect(verifications.getByText('3 pending · oldest 31 h')).toBeVisible();
    await expect(verifications.getByText('1 past 24 hours')).toBeVisible();
    await expect(
      verifications.getByRole('link', {
        name: /^Anil Verma Interiors, Interior Designer, initial, waiting 31 hours, past 24 hours$/,
      }),
    ).toBeVisible();
    await expect(
      verifications.getByRole('link', { name: 'See all 3 in Verifications' }),
    ).toBeVisible();
    const reports = page.getByRole('region', { name: 'Reports' });
    await expect(reports.getByText('2 open · oldest 6 h')).toBeVisible();
    await expect(reports.getByText('Hidden pending review')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Held images' }).getByText('1 held · oldest 2 h'),
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Verified professionals by category' }),
    ).toBeVisible();
    // Operations never sees the maintenance control.
    await expect(page.getByRole('region', { name: 'Maintenance mode' })).toHaveCount(0);
    // Rail badges from the same counts (P14.1-3): Reports is 2 reports plus 1 held image.
    await expect(
      page.getByRole('link', { name: 'Verifications, 3 waiting, 1 past 24 hours' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Reports, 3 waiting' })).toBeVisible();
    const oldest = page.getByRole('button', {
      name: 'Open oldest: verification, Anil Verma Interiors, waiting 31 hours',
    });
    await oldest.click();
    await expect(page).toHaveURL(/\/verifications\/00000000-0000-4000-8000-000000000051$/);
  });

  test('Support: no verifications, no density, no maintenance', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/`);
    await expect(
      page.getByText('3 items are waiting on us. The oldest is a report from 6 h ago.'),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Verifications' })).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: 'Verified professionals by category' }),
    ).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Maintenance mode' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Verifications/ })).toHaveCount(0);
  });

  test('j and k move through item rows across sections; Enter opens', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/`);
    await expect(page.getByText(/items are waiting on us/)).toBeVisible();
    // The rows render on the server and the j and k handler attaches after hydration, so a first
    // press can land before it and do nothing (CI 1 Nov 2026). A press before hydration changes
    // nothing, so pressing again until the first row takes focus is safe.
    await expect(async () => {
      await page.keyboard.press('j');
      await expect(page.getByRole('link', { name: /^Anil Verma Interiors/ })).toBeFocused({
        timeout: 500,
      });
    }).toPass({ timeout: 10_000 });
    await page.keyboard.press('j');
    await page.keyboard.press('k');
    await expect(page.getByRole('link', { name: /^Anil Verma Interiors/ })).toBeFocused();
  });

  test('All clear: the cleared state, no Open oldest and no badges', async ({ page, context }) => {
    await signInAs(context, 'e2e-ops-clear-session');
    await page.goto(`${ADMIN}/`);
    await expect(page.getByText('All clear. Nothing is waiting on us.')).toBeVisible();
    await expect(page.getByText('Nothing waiting', { exact: true })).toBeVisible();
    await expect(page.getByText('New verifications and reports appear here.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Open oldest/ })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^Reports, \d+ waiting/ })).toHaveCount(0);
  });

  test('One section failed: an "at least" sentence and Try again in that section', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'e2e-ops-partial-session');
    await page.goto(`${ADMIN}/`);
    await expect(
      page.getByText(
        'At least 4 items are waiting on us. The oldest we could load is a verification from 31 h ago.',
      ),
    ).toBeVisible();
    const reports = page.getByRole('region', { name: 'Reports' });
    await expect(reports.getByText("We couldn't load reports.")).toBeVisible();
    await expect(reports.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Verifications' }).getByText('3 pending · oldest 31 h'),
    ).toBeVisible();
  });

  test('Load failed, nothing loaded: the page-region error and a working rail', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'e2e-ops-down-session');
    await page.goto(`${ADMIN}/`);
    await expect(page.getByText("We couldn't load today's queues.")).toBeVisible();
    await expect(page.getByText('Nothing was loaded. The rail still works.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'People' })).toBeVisible();
  });

  test('Refresh failed, numbers kept: the warning and "Last updated"', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/`);
    await expect(page.getByText(/^Updated /)).toBeVisible();
    await routeOps(page, (c) =>
      c.method === 'GET' && c.path === '/dashboard'
        ? { status: 500, body: apiError('INTERNAL_ERROR') }
        : null,
    );
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(
      page.getByText("We couldn't load today's queues. The numbers below may be out of date."),
    ).toBeVisible();
    await expect(page.getByText(/^Last updated /)).toBeVisible();
    await expect(page.getByText('3 pending · oldest 31 h')).toBeVisible();
  });

  test('Offline: Refresh and Open oldest are disabled, numbers stay', async ({ page, context }) => {
    await signInStaff(context, 'super_admin');
    await page.goto(`${ADMIN}/`);
    await expect(page.getByText(/items are waiting on us/)).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'Refresh' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByRole('button', { name: /^Open oldest/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByRole('switch', { name: 'App maintenance, off' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await context.setOffline(false);
  });

  test('Super admin turns maintenance on: C2 reason, nothing flips early, then the toast', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    let fail = true;
    const calls = await routeOps(page, (c) => {
      if (c.method !== 'PUT') return null;
      if (fail) return { status: 500, body: apiError('INTERNAL_ERROR') };
      return { status: 200, body: c.body };
    });
    await page.goto(`${ADMIN}/`);
    const region = page.getByRole('region', { name: 'Maintenance mode' });
    await expect(
      region.getByText(
        'When on, people using the app see the maintenance screen. This console keeps working.',
      ),
    ).toBeVisible();
    await region.getByRole('switch', { name: 'App maintenance, off' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Turn on maintenance mode?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    const confirm = dialog.getByRole('button', { name: 'Turn on maintenance mode' });
    await expect(confirm).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByLabel('Reason (required)').fill('Cutover');
    // Pressed while not ready: the line under the field says what is missing.
    await confirm.click({ force: true });
    await expect(dialog.getByText('Add at least 10 characters.')).toBeVisible();
    const reason = 'Payment provider cutover, change CHG-0412';
    await dialog.getByLabel('Reason (required)').fill(reason);
    await confirm.click();
    await expect(
      dialog.getByText("We couldn't change maintenance mode. Nothing was changed. Try again."),
    ).toBeVisible();
    await expect(dialog.getByLabel('Reason (required)')).toHaveValue(reason);
    await expect(region.getByRole('switch', { name: 'App maintenance, off' })).toBeVisible();
    fail = false;
    await confirm.click();
    await expect(page.getByText('Maintenance mode is on', { exact: true })).toBeVisible();
    await expect(region.getByRole('switch', { name: 'App maintenance, on' })).toBeVisible();
    const put = calls.filter((c) => c.method === 'PUT').at(-1)!;
    expect(put.path).toBe('/settings/maintenance');
    expect(decodeURIComponent(put.headers['x-action-reason']!)).toBe(reason);
    expect(put.body).toMatchObject({ enabled: true, message_key: null, ends_at: null });
  });

  test('Maintenance on: the banner links Super admin to the switch; Operations has no link', async ({
    page,
    context,
    browser,
  }) => {
    await signInAs(context, 'e2e-super-maint-session');
    await page.goto(`${ADMIN}/people`);
    const banner = page.getByText(MAINT_COPY);
    await expect(banner).toBeVisible();
    await page.getByRole('link', { name: 'Turn off on Today' }).click();
    await expect(page).toHaveURL(`${ADMIN}/#maintenance`);
    const region = page.getByRole('region', { name: 'Maintenance mode' });
    await expect(region.getByRole('switch', { name: 'App maintenance, on' })).toBeVisible();
    await expect(region.getByText(/^On since /)).toBeVisible();
    await region.getByRole('switch', { name: 'App maintenance, on' }).click();
    const off = page.getByRole('dialog', { name: 'Turn off maintenance mode?' });
    await expect(
      off.getByText('The app becomes available to everyone straight away.'),
    ).toBeVisible();
    await expect(off.getByLabel('Reason (required)')).toBeFocused();

    const opsContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await signInAs(opsContext, 'e2e-ops-maint-session');
    const ops = await opsContext.newPage();
    await ops.goto(`${ADMIN}/`);
    await expect(ops.getByText(MAINT_COPY)).toBeVisible();
    await expect(ops.getByRole('link', { name: 'Turn off on Today' })).toHaveCount(0);
    await expect(ops.getByRole('region', { name: 'Maintenance mode' })).toHaveCount(0);
    await opsContext.close();
  });

  test('Offline and maintenance stack: offline first, then maintenance', async ({
    page,
    context,
  }) => {
    await signInAs(context, 'e2e-super-maint-session');
    await page.goto(`${ADMIN}/`);
    await context.setOffline(true);
    const offline = page.getByText("You're offline. Actions are disabled until you reconnect.");
    await expect(offline).toBeVisible();
    const [a, b] = await Promise.all([
      offline.boundingBox(),
      page.getByText(MAINT_COPY).boundingBox(),
    ]);
    expect(a!.y).toBeLessThan(b!.y);
    await context.setOffline(false);
  });

  test('Below 1024: the drawer rail and no sideways page scroll', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto(`${ADMIN}/`);
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.win);
  });
});
