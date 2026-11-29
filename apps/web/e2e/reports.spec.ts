import { expect, test } from '@playwright/test';
import { apiError, routeOps, uid } from './operations-routes';
import { signInAs, signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const HELD = uid(431);
const LINK = {
  url: 'http://127.0.0.1:4100/img/1.jpg',
  expires_at: '2099-01-01T00:00:00.000Z',
  mime: 'image/png',
  width: 1,
  height: 1,
};

// ADM-21 Reports queue (P14 7.7). Rows come from the stub API (stub-api.ts `reportsList`); the
// held-image read and decision are routed per test. The API's order and grouping are covered by
// apps/api/test/admin-reports.e2e.test.ts.
test.describe('ADM-21 Reports queue', () => {
  test.skip(({ isMobile }) => isMobile, 'Queue frames are drawn at 1280, 1024 and 900');
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1280, height: 900 }));

  test('All, each row kind: severity first, tags, names by role, held row, counts', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
    const table = page.getByRole('table', {
      name: 'Reports and held images, open, most serious and oldest first',
    });
    await expect(table.getByRole('link')).toHaveCount(6);
    await expect(
      table.getByRole('link', {
        name: 'Message, abuse, about a professional, high severity, waiting 6 hours',
      }),
    ).toBeVisible();
    await expect(
      table.getByRole('link', {
        name: 'Photo, inappropriate, about a professional, hidden pending review, high severity, 3 reporters, waiting 2 hours',
      }),
    ).toBeVisible();
    await expect(
      table.getByRole('link', { name: /^Tatva AI output, inappropriate, made by Tatva AI/ }),
    ).toBeVisible();
    await expect(table.getByRole('link', { name: /^Board, spam.*past 24 hours$/ })).toBeVisible();
    await expect(
      table.getByRole('button', { name: 'Held image, image check, waiting 2 hours' }),
    ).toBeVisible();
    await expect(table.getByText('In review: Kabir Sethi')).toBeVisible();
    await expect(table.getByText('Past 24 h')).toBeVisible();
    await expect(page.getByText('7 items')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Held images, 1' })).toBeVisible();
    // The message row opens the case with the conversation wording.
    await expect(table.getByRole('link', { name: /^Message,/ })).toHaveAttribute(
      'href',
      `/reports/${uid(412)}?t=message`,
    );
  });

  test('Tabs and filters are URL state; filtered empty offers Clear filters', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/reports`);
    await page.getByRole('link', { name: 'Past 24 hours, 1' }).click();
    await expect(page).toHaveURL(`${ADMIN}/reports?filter=past_sla`);
    await expect(page.getByText('1 item', { exact: true })).toBeVisible();
    await page.goto(`${ADMIN}/reports?target_type=user&reason=copyright`);
    await expect(page.getByText('No results for these filters')).toBeVisible();
    await page.getByRole('link', { name: 'Clear filters' }).first().click();
    await expect(page).toHaveURL(`${ADMIN}/reports`);
    await page.getByLabel('Type').selectOption('board');
    await expect(page).toHaveURL(`${ADMIN}/reports?target_type=board`);
    await expect(page.getByText('1 item', { exact: true })).toBeVisible();
  });

  test('Decided lists show the status pill and no Open oldest', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/reports?status=actioned`);
    await expect(page.getByText('Actioned', { exact: true }).last()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open oldest' })).toHaveCount(0);
    await page.goto(`${ADMIN}/reports?status=dismissed`);
    await expect(page.getByText('Dismissed', { exact: true }).last()).toBeVisible();
  });

  test('Cleared, and Load failed', async ({ page, context, browser }) => {
    await signInAs(context, 'e2e-ops-clear-session');
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByText('No open reports.')).toBeVisible();
    await expect(page.getByText('New reports appear here.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Today' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open oldest' })).toHaveCount(0);
    const down = await browser.newContext();
    await signInAs(down, 'e2e-ops-down-session');
    const p = await down.newPage();
    await p.goto(`${ADMIN}/reports`);
    await expect(p.getByText("We couldn't load reports.")).toBeVisible();
    await expect(p.getByText('Nothing was loaded. The rail still works.')).toBeVisible();
    await down.close();
  });

  test('Refresh failed keeps the rows under a warning', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByText('7 items')).toBeVisible();
    await routeOps(page, (c) =>
      c.method === 'GET' && c.path.startsWith('/reports?')
        ? { status: 500, body: apiError('INTERNAL_ERROR') }
        : null,
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(
      page.getByText("We couldn't refresh reports. These rows may be out of date."),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /^Message,/ })).toBeVisible();
  });

  test('j and k move through rows; o opens the first row', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByText('7 items')).toBeVisible();
    // The rows render on the server; the j and k handler attaches after hydration, so a first press
    // can land before it (CI 29 Oct and 1 Nov 2026). A press before hydration changes nothing, so
    // press again until the first row takes focus.
    await expect(async () => {
      await page.keyboard.press('j');
      await expect(page.getByRole('link', { name: /^Message,/ })).toBeFocused({ timeout: 500 });
    }).toPass({ timeout: 10_000 });
    await page.keyboard.press('j');
    await expect(page.getByRole('link', { name: /^Photo,/ })).toBeFocused();
    await page.keyboard.press('k');
    await expect(page.getByRole('link', { name: /^Message,/ })).toBeFocused();
    await page.keyboard.press('o');
    await expect(page).toHaveURL(`${ADMIN}/reports/${uid(412)}?t=message`);
  });

  test('Held image: the reason first, nothing fetched behind it; Release with a reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    const calls = await routeOps(page, (c) => {
      if (c.method === 'GET' && c.path === `/files/${HELD}`) return { status: 200, body: LINK };
      if (c.method === 'POST' && c.path === `/files/${HELD}/moderation`) {
        return { status: 200, body: { file_id: HELD, moderation_status: 'approved' } };
      }
      return null;
    });
    await page.goto(`${ADMIN}/reports`);
    await page.getByRole('button', { name: /^Held image, image check/ }).click();
    const reason = page.getByRole('dialog', { name: 'Why are you opening this image?' });
    await expect(reason.getByLabel('Reason')).toHaveValue('Report review');
    expect(calls.filter((c) => c.path.startsWith('/files/'))).toHaveLength(0);
    await reason.getByRole('button', { name: 'Open image' }).click();
    const panel = page.getByRole('dialog', { name: 'Held image review' });
    await expect(panel.getByRole('img', { name: 'Held portfolio photo' })).toBeVisible();
    await expect(
      panel.getByText('Opening this image is recorded with your name and reason.'),
    ).toBeVisible();
    const read = calls.find((c) => c.path === `/files/${HELD}`)!;
    expect(decodeURIComponent(read.headers['x-access-reason']!)).toBe('Report review');
    await panel.getByRole('button', { name: 'Release' }).click();
    const confirm = page.getByRole('dialog', { name: 'Release this image?' });
    await confirm.getByLabel('Reason (required)').fill('Finished kitchen, nothing wrong');
    await confirm.getByRole('button', { name: 'Release' }).click();
    await expect(page.getByText('Image released.')).toBeVisible();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body).toEqual({ decision: 'approve' });
  });

  test('Held image for Support: Remove only, Release says "Requires Ops role"', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'support');
    await routeOps(page, (c) =>
      c.method === 'GET' && c.path === `/files/${HELD}` ? { status: 200, body: LINK } : null,
    );
    await page.goto(`${ADMIN}/reports`);
    await page.getByRole('button', { name: /^Held image, image check/ }).click();
    await page.getByRole('button', { name: 'Open image' }).click();
    const panel = page.getByRole('dialog', { name: 'Held image review' });
    const release = panel.getByRole('button', { name: 'Release' });
    await expect(release).toHaveAttribute('aria-disabled', 'true');
    await expect(release).toHaveAccessibleDescription('Requires Ops role');
    await expect(panel.getByRole('button', { name: 'Remove' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });

  test('Offline: rows do not open and the filters are disabled', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByText('7 items')).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'Open oldest' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByLabel('Status')).toBeDisabled();
    await expect(page.getByRole('link', { name: /^Message,/ })).toHaveCount(0);
    await context.setOffline(false);
  });

  test('Below 1024: the table scrolls inside its box, the page never sideways', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto(`${ADMIN}/reports`);
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.win);
  });
});
