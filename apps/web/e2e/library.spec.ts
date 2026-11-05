import { expect, test, type Page } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// TC3.5 library console (ADM-30 to ADM-32) over the stub API (stub-api.ts). Browser writes are
// answered here with page.route; the writes, their audit rows, roles and effects are covered by
// apps/api/test/library*.e2e.test.ts.

const answer = (page: Page, path: string, status: number, body: unknown) =>
  page.route(`**/api/v1/admin/studio/library/${path}`, (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );

test.describe('Library (TC3.5)', () => {
  test('ADM-30: status tabs with counts; a row opens ADM-31', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio/library`);
    await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'Filter assets by status' });
    await expect(tabs.getByRole('link', { name: 'All, 2' })).toBeVisible();
    await expect(tabs.getByRole('link', { name: 'Approved, 1' })).toBeVisible();
    await expect(page.getByText('2 assets')).toBeVisible();
    await page.getByRole('link', { name: 'Planted balcony' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Planted balcony' })).toBeVisible();
    await expect(page.getByText('Photo for Tatva (staging test image)')).toBeVisible();
    await expect(page.getByText('Checked the photo and the licence.')).toBeVisible();
  });

  test('ADM-30: an empty tab says so in words', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio/library?status=published`);
    await expect(page.getByText('Nothing is published from the library.')).toBeVisible();
  });

  test('ADM-31: a refused publish lists every missing item in words', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await answer(page, `assets/${id(221)}/transition`, 409, {
      error: {
        code: 'LIBRARY_TRANSITION_REFUSED',
        message: 'refused',
        details: {
          from_status: 'approved',
          to_status: 'published',
          missing: ['title', 'licence_expired'],
        },
        request_id: 'req-e2e',
      },
    });
    await page.goto(`${ADMIN}/studio/library/${id(221)}`);
    await page.getByRole('button', { name: 'Publish' }).click();
    const dialog = page.getByRole('dialog', { name: 'Publish?' });
    await dialog.getByLabel('Reason (required)').fill('Rights checked against the agreement.');
    await dialog.getByRole('button', { name: 'Publish' }).click();
    await expect(dialog.getByText('Add a title.')).toBeVisible();
    await expect(dialog.getByText('The licence has expired.')).toBeVisible();
    await expect(dialog.getByText('LIBRARY_TRANSITION_REFUSED')).toHaveCount(0);
  });

  test('ADM-31: a research reference shows its link as text, never an image', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/studio/library/${id(222)}`);
    await expect(page.getByText('https://www.pinterest.com/pin/12345')).toBeVisible();
    await expect(page.locator('img[src*="pinterest"]')).toHaveCount(0);
    await expect(page.locator('a[href*="pinterest"]')).toHaveCount(0);
  });

  test('Support reads with every write locked', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/studio/library/${id(221)}`);
    await expect(page.getByRole('button', { name: 'Publish' })).toBeDisabled();
    await expect(page.getByText('Requires Ops role').first()).toBeVisible();
  });

  test('ADM-32: sources and licences with their forms; import for Super admins', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    await page.goto(`${ADMIN}/studio/library/sources`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Sources and licences' }),
    ).toBeVisible();
    await expect(page.getByRole('table', { name: 'Library sources' })).toContainText(
      'Tatva editorial',
    );
    await expect(page.getByRole('table', { name: 'Library licences' })).toContainText(
      'Tatva assignment',
    );
    await expect(page.getByRole('button', { name: 'Start import' })).toBeEnabled();
    await page.getByRole('button', { name: 'Add source' }).click();
    await expect(page.getByRole('dialog', { name: 'Add a source' })).toBeVisible();
  });
});
