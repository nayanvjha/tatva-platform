import { expect, test, type Page } from '@playwright/test';
import { signInStaff } from './session';
import { apiError, routeQueue } from './verification-routes';

const ADMIN = 'http://admin.localhost:3000';
const QUEUE = `${ADMIN}/verifications`;

const table = (page: Page) => page.getByRole('table', { name: /^Verification cases/ });

/** Shows the tab again until the page has hydrated and the background read has answered. */
async function returnToTab(page: Page, expectation: () => Promise<void>) {
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expectation();
  }).toPass({ timeout: 15_000 });
}

// ST-ADM-03 in the browser: the rows come from the stub API (stub-api.ts, three pending, one
// sent back, one verified, one rejected); the real route 6 is covered by
// apps/api/test/admin-verification.e2e.test.ts.
test.describe('ADM-03 verification queue (P7 phase 2.7)', () => {
  test.beforeEach(async ({ context, page }) => {
    await signInStaff(context, 'ops');
    await routeQueue(page);
  });

  test('Pending: oldest first, tab counts, one late pill, Kind, duplicate tag, Open oldest', async ({
    page,
  }) => {
    await page.goto(QUEUE);
    await expect(page.getByRole('heading', { level: 1, name: 'Verifications' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Pending, 3' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('link', { name: 'Needs more, 1' })).toBeVisible();
    await expect(page.getByText('3 cases')).toBeVisible();
    const rows = table(page).getByRole('row');
    await expect(rows.nth(1)).toContainText('Anil Verma Interiors');
    await expect(rows.nth(1)).toContainText('Past 24 h');
    await expect(rows.nth(2)).toContainText('Sharma Woodworks');
    await expect(rows.nth(2)).toContainText('Re-review');
    await expect(rows.nth(3)).toContainText('Possible duplicate');
    await expect(rows.nth(3)).toContainText('Gurugram Tile and Stone Works');
    await expect(table(page).getByText('Past 24 h', { exact: true })).toHaveCount(1);
    await expect(table(page).getByRole('columnheader', { name: 'Waiting' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await expect(page.getByRole('link', { name: 'Open oldest' })).toHaveAttribute(
      'href',
      '/verifications/00000000-0000-4000-8000-000000000051',
    );
  });

  test('sorting by Waiting puts the newest first and keeps it in the URL', async ({ page }) => {
    await page.goto(QUEUE);
    await table(page).getByRole('link', { name: 'Waiting' }).click();
    await expect(page).toHaveURL(/sort=newest/);
    await expect(table(page).getByRole('row').nth(1)).toContainText('Deepak Yadav');
    await expect(table(page).getByRole('columnheader', { name: 'Waiting' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  });

  test('Needs more, Verified and Rejected tabs', async ({ page }) => {
    await page.goto(QUEUE);
    await page.getByRole('link', { name: 'Needs more, 1' }).click();
    await expect(page).toHaveURL(/status=needs_more/);
    await expect(
      table(page).getByRole('columnheader', { name: 'Waiting on professional' }),
    ).toBeVisible();
    await expect(table(page)).toContainText('Ritu Malhotra Design');
    await expect(table(page).getByText('Past 24 h', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open oldest' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Verified', exact: true }).click();
    await expect(table(page)).toContainText('Meera Krishnan Design Studio');
    await expect(table(page).getByRole('columnheader', { name: 'Decided by' })).toBeVisible();
    await page.getByRole('link', { name: 'Rejected', exact: true }).click();
    await expect(table(page)).toContainText('Decor Point Gurugram');
    await expect(table(page)).toContainText('Kabir Sethi');
  });

  test('filters: Kind, the Past 24 hours chip, filtered empty, Clear filters', async ({ page }) => {
    await page.goto(QUEUE);
    await page.getByRole('combobox', { name: 'Kind' }).selectOption('re_review');
    await expect(page).toHaveURL(/kind=re_review/);
    await expect(page.getByText('1 case', { exact: true })).toBeVisible();
    await expect(table(page)).toContainText('Sharma Woodworks');
    await page.getByRole('button', { name: 'Past 24 hours' }).click();
    await expect(page).toHaveURL(/late=1/);
    await expect(page.getByRole('button', { name: 'Past 24 hours' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(table(page).getByText('No results for these filters')).toBeVisible();
    await table(page).getByRole('link', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(QUEUE);
    await expect(page.getByText('3 cases')).toBeVisible();
  });

  test('search applies after a pause; no match says so and keeps the text', async ({ page }) => {
    await page.goto(QUEUE);
    const search = page.getByRole('searchbox', { name: 'Search by professional or business name' });
    await search.fill('sharma');
    await expect(page).toHaveURL(/q=sharma/);
    await expect(page.getByText('1 case', { exact: true })).toBeVisible();
    await search.fill('kanika b');
    await search.press('Enter');
    await expect(table(page).getByText("No case matches 'kanika b'")).toBeVisible();
    await expect(search).toHaveValue('kanika b');
    await expect(page.getByRole('link', { name: 'Open oldest' })).toHaveCount(0);
  });

  test('Error, nothing loaded: Try again keeps the tab and filters', async ({ page }) => {
    await page.goto(`${QUEUE}?q=stub-error`);
    await expect(
      page.getByRole('alert').filter({ hasText: "We couldn't load the queue." }),
    ).toContainText('Try again. Your tab and filters are kept.');
    await expect(page.getByRole('link', { name: 'Try again' })).toHaveAttribute(
      'href',
      '/verifications?q=stub-error',
    );
    await expect(page.getByRole('link', { name: 'Pending', exact: true })).toBeVisible();
  });

  test('keyboard: / focuses search, j and k move between rows, o opens the oldest', async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Keyboard shortcuts are a desktop console behaviour (D-P7-27).');
    await page.goto(QUEUE);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    // The shortcut listener attaches on hydration, which can come after `goto` resolves (seen on
    // CI after phase 2.8): press again until it takes.
    const search = page.getByRole('searchbox', { name: 'Search by professional or business name' });
    await expect(async () => {
      await page.keyboard.press('/');
      await expect(search).toBeFocused({ timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await page.locator('h1').click();
    await page.keyboard.press('j');
    await expect(table(page).getByRole('link', { name: 'Anil Verma Interiors' })).toBeFocused();
    await page.keyboard.press('j');
    await expect(table(page).getByRole('link', { name: 'Sharma Woodworks' })).toBeFocused();
    await page.keyboard.press('k');
    await expect(table(page).getByRole('link', { name: 'Anil Verma Interiors' })).toBeFocused();
    await page.locator('h1').click();
    await page.keyboard.press('o');
    await expect(page).toHaveURL(/\/verifications\/00000000-0000-4000-8000-000000000051$/);
  });

  test('Offline: rows stay readable, controls are disabled and rows do not open', async ({
    page,
    context,
  }) => {
    await page.goto(QUEUE);
    await context.setOffline(true);
    await expect(
      page.getByText("You're offline. Actions are disabled until you reconnect."),
    ).toBeVisible();
    await expect(
      page.getByRole('searchbox', { name: 'Search by professional or business name' }),
    ).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Past 24 hours' })).toBeDisabled();
    await table(page).getByRole('link', { name: 'Anil Verma Interiors' }).click({ force: true });
    await expect(page).toHaveURL(QUEUE);
    await context.setOffline(false);
  });

  test('Stale on return: a changed list says so and waits for Refresh', async ({ page }) => {
    await page.unroute('**/api/v1/admin/verifications?*');
    await routeQueue(page, () => ({
      status: 200,
      body: { items: [], counts: { pending: 2, needs_more: 1, past_24h: 0 }, total: 0, page: 1 },
    }));
    await page.goto(QUEUE);
    await returnToTab(page, () =>
      expect(page.getByText('This list changed while you were away.')).toBeVisible({
        timeout: 1000,
      }),
    );
    await expect(table(page)).toContainText('Anil Verma Interiors');
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();
  });

  test('Refresh failed: the rows stay under the warning', async ({ page }) => {
    await page.unroute('**/api/v1/admin/verifications?*');
    await routeQueue(page, () => ({ status: 500, body: apiError('INTERNAL_ERROR') }));
    await page.goto(QUEUE);
    await returnToTab(page, () =>
      expect(
        page.getByText("We couldn't refresh the queue. These rows may be out of date."),
      ).toBeVisible({ timeout: 1000 }),
    );
    await expect(table(page)).toContainText('Anil Verma Interiors');
  });

  test('Session ended: sign in again returns to the same tab and filters', async ({ page }) => {
    await page.unroute('**/api/v1/admin/verifications?*');
    await routeQueue(page, () => ({
      status: 401,
      body: apiError('SESSION_EXPIRED', { reason: 'idle' }),
    }));
    await page.goto(`${QUEUE}?status=needs_more`);
    const dialog = page.getByRole('dialog', { name: 'Sign in again to continue' });
    await returnToTab(page, () => expect(dialog).toBeVisible({ timeout: 1000 }));
    await expect(dialog.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?ended=idle&next=%2Fverifications%3Fstatus%3Dneeds_more',
    );
  });

  test('Return after a decision: the page-top success Banner and focus on the first row', async ({
    page,
  }) => {
    // Seed the hand-off before the page's scripts run, once per tab: setting it after goto could
    // race the first page's late hydration, which would take the notice before the reload (seen
    // on CI after phase 2.8).
    await page.addInitScript(() => {
      if (sessionStorage.getItem('e2e.decided.seeded')) return;
      sessionStorage.setItem('e2e.decided.seeded', '1');
      sessionStorage.setItem(
        'tatva.admin.verification.decided',
        'Decision saved. Anil Verma Interiors has been notified.',
      );
    });
    await page.goto(QUEUE);
    await expect(
      page.getByText('Decision saved. Anil Verma Interiors has been notified.'),
    ).toBeVisible();
    await expect(table(page).getByRole('link', { name: 'Anil Verma Interiors' })).toBeFocused();
    await page.reload();
    await expect(page.getByText('Decision saved.', { exact: false })).toHaveCount(0);
  });
});

test.describe('ADM-03 for support (D-P7-39)', () => {
  test('Support, forbidden: the page, no rail item, no rows', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(QUEUE);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Verifications require the Ops role.' }),
    ).toBeVisible();
    await expect(
      page.getByText('Your role does not include verification. No case data was requested.'),
    ).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
  });
});
