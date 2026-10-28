import { expect, test, type Page } from '@playwright/test';
import {
  apiError,
  listItem,
  routeOps,
  uid,
  type OpsAnswer,
  type OpsCall,
} from './operations-routes';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';

const VERMA = [
  listItem(4471, 'Anil Verma'),
  listItem(9034, 'Karan Verma', {
    roles: ['homeowner', 'professional'],
    verification_status: 'pending',
  }),
  listItem(1186, 'Sunita Verma', { roles: ['homeowner'], verification_status: null }),
];

/** Answers POST /users/search from `reply`; everything else goes to the stub. */
async function routeSearch(page: Page, reply: (call: OpsCall) => OpsAnswer) {
  return routeOps(page, (c) =>
    c.method === 'POST' && c.path === '/users/search' ? reply(c) : null,
  );
}

// ADM-04 People (P14 7.6). Searches run in the browser and are routed here; the filter browse is
// read on the server from the stub API (stub-api.ts `usersBrowse`). The API's rules (body only,
// the audited phone search) are covered by apps/api/test/admin-people.e2e.test.ts.
test.describe('ADM-04 People', () => {
  test.skip(({ isMobile }) => isMobile, 'People frames are drawn at 1280 and 900');
  test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInStaff(context, 'ops');
  });

  test('Before any search: two searches, no list of everyone', async ({ page }) => {
    await page.goto(`${ADMIN}/people`);
    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible();
    await expect(page.getByText('Search by phone number, name or account ID.')).toBeVisible();
    await expect(page.getByLabel('Name or account ID')).toBeVisible();
    await expect(page.getByLabel('Phone number')).toBeVisible();
    await expect(page.getByText('Phone searches are recorded with your reason.')).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
    await page.keyboard.press('/');
    await expect(page.getByLabel('Name or account ID')).toBeFocused();
  });

  test('Name results: the name travels in the body and never reaches the URL', async ({ page }) => {
    const calls = await routeSearch(page, () => ({ status: 200, body: { data: VERMA } }));
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Name or account ID').fill('verma');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText('3 people')).toBeVisible();
    const table = page.getByRole('table', { name: 'People' });
    await expect(
      table.getByRole('row', { name: /Anil Verma.*ending 4471.*Professional.*Active.*Verified/ }),
    ).toBeVisible();
    await expect(table.getByRole('row', { name: /Sunita Verma.*Homeowner/ })).not.toContainText(
      'Verified',
    );
    await expect(table.getByRole('link', { name: 'Anil Verma' })).toHaveAttribute(
      'href',
      `/people/${uid(4471)}`,
    );
    expect(page.url()).toBe(`${ADMIN}/people`);
    const search = calls.find((c) => c.path === '/users/search')!;
    expect(search.body).toEqual({ name: 'verma' });
    expect(search.headers['x-access-reason']).toBeUndefined();
  });

  test('An account ID searches by id; a deleted account opens as "Former member"', async ({
    page,
  }) => {
    const calls = await routeSearch(page, () => ({
      status: 200,
      body: {
        data: [
          listItem(9469, null, {
            status: 'deleted',
            roles: [],
            verification_status: null,
            phone_masked: undefined,
          }),
        ],
      },
    }));
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Name or account ID').fill(uid(9469));
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText('1 person')).toBeVisible();
    await expect(page.getByRole('row', { name: /Former member.*Deleted/ })).toBeVisible();
    expect(calls.find((c) => c.path === '/users/search')!.body).toEqual({ user_id: uid(9469) });
  });

  test('Field messages are checked before any request', async ({ page }) => {
    const calls = await routeSearch(page, () => ({ status: 200, body: { data: [] } }));
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Name or account ID').fill('98765 43210');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(
      page.getByText('That looks like a phone number. Use the phone field.'),
    ).toBeVisible();
    await page.getByLabel('Phone number').fill('98765');
    await page.getByRole('button', { name: 'Search by phone' }).click();
    await expect(page.getByText('Enter a 10-digit mobile number.')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(calls.filter((c) => c.path === '/users/search')).toHaveLength(0);
  });

  test('Phone search: the access reason first, then one match, the number never echoed', async ({
    page,
  }) => {
    const calls = await routeSearch(page, () => ({
      status: 200,
      body: {
        data: [
          listItem(3210, 'Rohit Bansal', {
            status: 'suspended',
            suspended_at: '2026-10-03T06:00:00.000Z',
          }),
        ],
      },
    }));
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Phone number').fill('98765 43210');
    await page.getByRole('button', { name: 'Search by phone' }).click();
    const dialog = page.getByRole('dialog', { name: 'Why are you searching by phone?' });
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Search' });
    await confirm.click({ force: true });
    await expect(dialog.getByText('Add a reason. It is saved in the audit log.')).toBeVisible();
    expect(calls.filter((c) => c.path === '/users/search')).toHaveLength(0);
    await dialog.getByLabel('Reason').selectOption('Support ticket');
    await expect(dialog.getByLabel('Reference', { exact: true })).toBeVisible();
    await dialog.getByLabel('Reference', { exact: true }).fill('T-2291');
    await confirm.click();
    await expect(page.getByText('1 person matches that phone number.')).toBeVisible();
    await expect(
      page.getByRole('row', { name: /Rohit Bansal.*ending 3210.*Suspended/ }),
    ).toBeVisible();
    await expect(page.getByLabel('Phone number')).toHaveValue('');
    const search = calls.find((c) => c.path === '/users/search')!;
    expect(search.body).toEqual({ phone: '98765 43210' });
    expect(decodeURIComponent(search.headers['x-access-reason']!)).toBe('Support ticket: T-2291');
    expect(page.url()).not.toMatch(/\d{5}/);
    await expect(page.getByText('98765 43210')).toHaveCount(0);
  });

  test('No match by name keeps the query; no match by phone does not echo it', async ({ page }) => {
    await routeSearch(page, () => ({ status: 200, body: { data: [] } }));
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Name or account ID').fill('rohit bansel');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText("No one matches 'rohit bansel'.")).toBeVisible();
    await expect(page.getByText('Check the spelling or try the phone number.')).toBeVisible();
    await expect(page.getByLabel('Name or account ID')).toHaveValue('rohit bansel');
    await page.getByLabel('Phone number').fill('9876543210');
    await page.getByRole('button', { name: 'Search by phone' }).click();
    const dialog = page.getByRole('dialog', { name: 'Why are you searching by phone?' });
    await dialog.getByLabel('Reason').selectOption('Report review');
    await dialog.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByText('No one matches that phone number.')).toBeVisible();
    await expect(page.getByText('9876543210')).toHaveCount(0);
  });

  test('Search failed keeps a name query; too many searches says when to try again', async ({
    page,
  }) => {
    let answer: OpsAnswer = { status: 500, body: apiError('INTERNAL_ERROR') };
    await routeSearch(page, () => answer);
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Name or account ID').fill('verma');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText("We couldn't search right now.")).toBeVisible();
    await expect(page.getByText('Try again. Your search text is kept.')).toBeVisible();
    await expect(page.getByLabel('Name or account ID')).toHaveValue('verma');
    answer = { status: 429, body: apiError('RATE_LIMITED', { retry_after_s: 300 }) };
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(
      page.getByText('Too many searches in a short time. Try again in 5 minutes.'),
    ).toBeVisible();
  });

  test('Filtered browse: status and role in the URL, no search needed', async ({ page }) => {
    await page.goto(`${ADMIN}/people?status=suspended&role=professional`);
    await expect(page.getByText('2 people')).toBeVisible();
    await expect(page.getByRole('row', { name: /Rohit Bansal.*Suspended/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /Deepak Yadav.*Rejected/ })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Suspended' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(`${ADMIN}/people`);
    await expect(page.getByText('Search by phone number, name or account ID.')).toBeVisible();
  });

  test('Filtered empty differs from no match', async ({ page }) => {
    await routeSearch(page, () => ({ status: 200, body: { data: VERMA } }));
    await page.goto(`${ADMIN}/people?status=deletion_pending`);
    await page.getByLabel('Name or account ID').fill('verma');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText('No results for these filters')).toBeVisible();
  });

  test('Offline: both searches and the filters are disabled', async ({ page, context }) => {
    await page.goto(`${ADMIN}/people`);
    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Search by phone' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByLabel('Role')).toBeDisabled();
    await context.setOffline(false);
  });

  test('Below 1024: the fields stack and the page never scrolls sideways', async ({ page }) => {
    await routeSearch(page, () => ({ status: 200, body: { data: VERMA } }));
    await page.setViewportSize({ width: 900, height: 900 });
    await page.goto(`${ADMIN}/people`);
    await page.getByLabel('Name or account ID').fill('verma');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText('3 people')).toBeVisible();
    const name = await page.getByLabel('Name or account ID').boundingBox();
    const phone = await page.getByLabel('Phone number').boundingBox();
    expect(phone!.y).toBeGreaterThan(name!.y);
    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.win);
  });
});
