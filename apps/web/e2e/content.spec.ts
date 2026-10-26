import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';

// MB-6 content screens over the stub API (stub-api.ts). The writes, their audit rows and their
// effects are covered by apps/api/test/mb6-content.e2e.test.ts.
test.describe('Styles (MB-6)', () => {
  test('Super admin: tabs with counts, Publish on a draft, Retire needs a replacement', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'super_admin');
    await page.goto(`${ADMIN}/styles`);
    await expect(page.getByRole('heading', { level: 1, name: 'Styles' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Draft, 1' })).toBeVisible();
    await expect(page.getByText('3 styles')).toBeVisible();
    const table = page.getByRole('table', { name: 'Styles' });
    await expect(table.getByRole('row', { name: /Colonial.*Inactive/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish Japandi' })).toBeVisible();

    await page.getByRole('button', { name: 'Retire Modern' }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Retire Modern?' });
    await expect(dialog.getByText('4 projects move to the replacement.')).toBeVisible();
    await expect(dialog.getByLabel('Replacement style')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Retire style' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('Operations: Add style, Publish locked with the role line', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/styles`);
    await expect(page.getByRole('button', { name: 'Add style' })).toBeEnabled();
    const publish = page.getByRole('button', { name: 'Publish Japandi' });
    await expect(publish).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('button', { name: 'Add style' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a style' });
    await dialog.getByLabel('Name').fill('Warm Minimal');
    await expect(dialog.getByLabel('Slug')).toHaveValue('warm-minimal');
  });

  test('Support reads without actions', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/styles`);
    await expect(page.getByRole('table', { name: 'Styles' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add style' })).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Actions' })).toHaveCount(0);
  });
});

test.describe('Ideas (MB-6)', () => {
  test('Operations exclude a photo and remove a tag, each behind a reason', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ideas`);
    await expect(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Photos in Ideas' });
    await expect(
      table.getByRole('row', { name: /Kitchen in Sector 56.*Sharma Woodworks/ }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Exclude from Ideas: Kitchen in Sector 56' }).click();
    const exclude = page.getByRole('alertdialog', { name: 'Exclude this photo from Ideas?' });
    await expect(exclude.getByText(/stays on the professional/)).toBeVisible();
    await exclude.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: 'Remove tag Island' }).click();
    await expect(page.getByRole('alertdialog', { name: 'Remove the tag Island?' })).toBeVisible();
  });

  test('the Excluded tab shows when and offers Include', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ideas?state=excluded`);
    const table = page.getByRole('table', { name: 'Photos excluded from Ideas' });
    await expect(table.getByRole('columnheader', { name: 'Excluded on' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Include in Ideas: Bathroom in DLF Phase 5' }),
    ).toBeVisible();
  });
});

test.describe('Removal requests (MB-6)', () => {
  test('overdue first with the danger pill and the Overdue count; resolve asks for the outcome', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/removal-requests`);
    await expect(page.getByRole('heading', { level: 1, name: 'Removal requests' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Overdue, 1' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Removal requests, soonest due first' });
    const order = table.getByRole('row', { name: /Government order.*MEITY-2026-114.*Overdue/ });
    await expect(order).toBeVisible();
    const rights = table.getByRole('row', { name: /Rights holder notice.*Acknowledge by.*Open/ });
    await expect(rights).toBeVisible();

    await order.getByRole('button', { name: /^Resolve request/ }).click();
    const dialog = page.getByRole('alertdialog', { name: 'Resolve this request?' });
    await expect(dialog.getByLabel('Outcome')).toHaveValue('removed');
    await dialog.getByLabel('Outcome').selectOption('rejected_with_reason');
    // A rejection is not destructive, so the dialog is a plain dialog from here on.
    const reject = page.getByRole('dialog', { name: 'Resolve this request?' });
    await expect(reject.getByLabel('Staff note')).toBeVisible();
  });

  test('Log a request names the clock for the kind', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/removal-requests`);
    await page.getByRole('button', { name: 'Log a request' }).click();
    const dialog = page.getByRole('dialog', { name: 'Log a removal request' });
    await dialog.getByLabel('Kind of notice').selectOption('government_order');
    await expect(dialog.getByText('Must be removed within 3 hours of receipt.')).toBeVisible();
    await expect(dialog.getByLabel('Order reference')).toBeVisible();
  });

  test('Support sees the list with the controls disabled', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/removal-requests`);
    await expect(page.getByRole('button', { name: 'Log a request' })).toHaveCount(0);
    const resolve = page.getByRole('button', { name: /^Resolve request/ }).first();
    await expect(resolve).toHaveAttribute('aria-disabled', 'true');
  });
});

test.describe('Image review duplicates (MB-6)', () => {
  test('the Duplicates tab lists matched images with the badge', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/images?filter=duplicates`);
    await expect(page.getByRole('link', { name: 'Duplicates' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByText('1 waiting')).toBeVisible();
    await expect(page.getByRole('row', { name: /Kitchen in Sector 56.*Exact copy/ })).toBeVisible();
  });
});
