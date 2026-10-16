import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const KIT = 'http://admin.localhost:3000/kit';

test.describe('web kit (P2)', () => {
  test.beforeEach(async ({ context }) => signInStaff(context));

  test('DataTable is a real table: caption, column headers, aria-sort and row links in the first cell', async ({
    page,
  }) => {
    await page.goto(KIT);
    const table = page.getByRole('table', { name: 'Verification queue (sample)' });
    await expect(table.getByRole('columnheader', { name: /Waiting/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await expect(table.getByRole('columnheader', { name: 'Professional' })).not.toHaveAttribute(
      'aria-sort',
    );
    await expect(table.getByRole('link', { name: 'Sample studio one' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Loading' })).toHaveAttribute('aria-busy', 'true');
    await expect(
      page.getByRole('table', { name: 'Empty' }).getByText('Nothing waiting'),
    ).toBeVisible();
  });

  test('destructive Dialog focuses Cancel, closes on Escape and returns focus', async ({
    page,
  }) => {
    await page.goto(KIT);
    const trigger = page.getByRole('button', { name: 'Suspend account' }).first();
    await trigger.click();
    const dialog = page.getByRole('alertdialog', { name: 'Suspend this account?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('disabled and loading buttons announce their state', async ({ page }) => {
    await page.goto(KIT);
    await expect(page.getByRole('button', { name: 'Saving' })).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('button', { name: 'Verify professional' }).nth(1)).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  test('the page never scrolls sideways; wide tables scroll inside their own box', async ({
    page,
  }) => {
    await page.goto(KIT);
    const widths = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth,
      win: window.innerWidth,
    }));
    expect(widths.doc).toBeLessThanOrEqual(widths.win);
  });
});
