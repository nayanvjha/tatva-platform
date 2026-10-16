import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const ARCHITECT = '00000000-0000-4000-8000-000000000003';

// Reads come from the stub API (stub-api.ts); browser writes are answered with page.route here.
// Role rules and the writes themselves are covered by apps/api/test/admin-taxonomy.e2e.test.ts.
test.describe('ADM-14 Categories and services', () => {
  test('list: tabs with counts, search, the count and the pager', async ({ page, context }) => {
    await signInStaff(context);
    await page.goto(`${ADMIN}/categories`);
    await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
    const tabs = page.getByRole('navigation', { name: 'Filter by status' });
    await expect(tabs.getByRole('link', { name: 'All, 4' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(tabs.getByRole('link', { name: 'Draft, 1' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Categories' });
    await expect(
      table.getByRole('row', { name: /Architect.*Active.*Council of Architecture/ }),
    ).toBeVisible();
    await expect(page.getByText('4 categories')).toBeVisible();
    await expect(page.getByText('1 to 4 of 4')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search by name' }).fill('solar');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/q=solar/);
    await expect(page.getByText('1 category')).toBeVisible();
    await tabs.getByRole('link', { name: 'Inactive, 1' }).click();
    await expect(page.getByText('No results for these filters')).toBeVisible();
    await page.getByRole('link', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(`${ADMIN}/categories`);
  });

  test('Support reads the list without the Target column or Add category', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/categories`);
    const table = page.getByRole('table', { name: 'Categories' });
    await expect(table.getByRole('columnheader', { name: 'Status' })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Target' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Add category' })).toHaveCount(0);
  });

  test('editor: the header line, the registration banner, services, and the publish-free live actions', async ({
    page,
    context,
  }) => {
    await signInStaff(context);
    await page.goto(`${ADMIN}/categories/${ARCHITECT}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Architect' })).toBeVisible();
    await expect(page.getByText('Version 3 · published Sat 3 Oct 2026')).toBeVisible();
    await expect(
      page.getByText(/must give a Council of Architecture registration number/),
    ).toBeVisible();
    await expect(
      page.getByRole('switch', { name: 'Residential architecture, active' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.getByLabel('Description').fill('Registered architects for homes.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save changes to Architect?' });
    await expect(dialog.getByText('This becomes version 4.', { exact: false })).toBeVisible();
    // The confirm reads as not ready; pressing it shows what is missing.
    await dialog.getByRole('button', { name: 'Save changes' }).click({ force: true });
    await expect(dialog.getByText('Add a reason. It is saved in the audit log.')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('conflict on save names who saved first and removes the actions', async ({
    page,
    context,
  }) => {
    await signInStaff(context);
    await page.route(`**/api/v1/admin/taxonomy/categories/${ARCHITECT}`, (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'INVALID_STATE',
            message: 'changed',
            details: {
              reason: 'changed',
              changed_by: 'Ritu Malhotra',
              changed_at: '2026-10-05T09:35:00.000Z',
            },
            request_id: 'e2e',
          },
        }),
      }),
    );
    await page.goto(`${ADMIN}/categories/${ARCHITECT}`);
    await page.getByLabel('Description').fill('Description shortened.');
    await page.getByRole('button', { name: 'Save changes' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save changes to Architect?' });
    await dialog.getByLabel('Reason (required)').fill('Description shortened.');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(
      page.getByText(
        'This category was changed by Ritu Malhotra at 3:05 pm. Reload to see the current version.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    await expect(page.getByText('Your unsaved reason')).toBeVisible();
  });

  test('an unknown category is not available, inside the shell', async ({ page, context }) => {
    await signInStaff(context);
    await page.goto(`${ADMIN}/categories/00000000-0000-4000-8000-0000000000ff`);
    await expect(
      page.getByRole('heading', { name: "This category isn't available." }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to Categories' })).toBeVisible();
    await expect(page.getByText('Error code NOT_FOUND')).toBeVisible();
  });

  test('add category opens a new draft editor whose slug fills from the name', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/categories`);
    await page.getByRole('link', { name: 'Add category' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New category' })).toBeVisible();
    await page.getByLabel('Name', { exact: true }).fill('Acoustic Panels');
    await expect(page.getByLabel('Slug')).toHaveValue('acoustic-panels');
    await page.getByRole('button', { name: 'Save draft' }).click();
    const dialog = page.getByRole('dialog', { name: 'Save this draft?' });
    await expect(
      dialog.getByText('The draft is saved. Nothing changes in the apps.'),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

test.describe('ADM-15 Areas', () => {
  test('tabs with Off, the city count, "Not set", row actions named with the locality', async ({
    page,
    context,
    isMobile,
  }) => {
    await signInStaff(context);
    await page.goto(`${ADMIN}/areas`);
    await expect(page.getByRole('heading', { level: 1, name: 'Areas' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Off, 1' })).toBeVisible();
    await expect(page.getByText('City: Gurugram · 3 localities')).toBeVisible();
    await expect(page.getByText('Not set').first()).toBeVisible();
    await page.getByRole('button', { name: 'Edit Sector 43' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Sector 43' });
    await expect(dialog.getByLabel('Slug')).toHaveAttribute('readonly', '');
    if (isMobile) await expect(dialog.getByText('Shown in area pickers')).toBeVisible();
    await dialog.getByLabel('Pincode (optional)').fill('02200');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText('Enter a 6-digit pincode, or leave it empty.')).toBeVisible();
    await expect(dialog.getByText('Add a reason. It is saved in the audit log.')).toBeVisible();
  });

  test('Operations reads, with Add locality disabled and the role line', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/areas`);
    await expect(page.getByRole('button', { name: 'Add locality' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(page.getByText('Requires Super admin role')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
  });

  test('Support by direct URL: forbidden, no data', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/areas`);
    await expect(
      page.getByRole('heading', { name: 'Areas require the Operations or Super admin role.' }),
    ).toBeVisible();
    await expect(page.getByText('Error code STAFF_ROLE_REQUIRED')).toBeVisible();
    await expect(page.getByRole('table')).toHaveCount(0);
  });
});
