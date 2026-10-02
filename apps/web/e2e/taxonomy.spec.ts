import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';

// Reads come from the stub API (stub-api.ts); writes and role rules are covered by the API tests.
test.describe('ADM-14 and ADM-15', () => {
  test.beforeEach(async ({ context }) => signInStaff(context));

  test('categories list shows status and opens the editor', async ({ page }) => {
    await page.goto(`${ADMIN}/categories`);
    await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Categories' });
    await expect(table.getByRole('row', { name: /Solar Installers.*Draft/ })).toBeVisible();
    await expect(page.getByText('2 categories')).toBeVisible();
    await table.getByRole('link', { name: 'Interior Designers' }).click();
    // Server-rendered navigation; allow for a cold server under parallel workers.
    await expect(page.getByRole('heading', { level: 1, name: 'Interior Designers' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: 'Deactivate' })).toBeVisible();
    await expect(page.getByText('No services yet')).toBeVisible();
  });

  test('adding a category needs a name and a reason', async ({ page }) => {
    await page.goto(`${ADMIN}/categories`);
    await page.getByRole('button', { name: 'Add category' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a category' });
    const save = dialog.getByRole('button', { name: 'Save draft' });
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByLabel('Name').fill('Acoustic Panels');
    await expect(dialog.getByLabel('Slug')).toHaveValue('acoustic-panels');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await dialog.getByLabel('Reason').fill('Requested by professionals');
    await expect(save).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('areas list the Gurugram localities with row actions', async ({ page }) => {
    await page.goto(`${ADMIN}/areas`);
    await expect(page.getByRole('heading', { level: 1, name: 'Areas' })).toBeVisible();
    await expect(page.getByText('2 areas, 2 active')).toBeVisible();
    await page.getByRole('button', { name: 'Edit Sector 43' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit Sector 43' });
    await dialog.getByLabel('Pincode').fill('02200');
    await expect(dialog.getByText('Enter a 6-digit pincode.')).toBeVisible();
  });
});
