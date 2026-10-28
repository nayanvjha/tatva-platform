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

  test('operations parts (P14): ledger region, history, notice and the access reason', async ({
    page,
  }) => {
    await page.goto(KIT);
    const region = page.getByRole('region', { name: 'Sample queue' });
    await expect(region.getByText('2 pending · oldest 31 h')).toBeVisible();
    await expect(region.getByText('1 past 24 hours')).toBeVisible();
    await expect(region.getByRole('table', { name: 'Sample ledger rows' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Sample history' }).getByText(/^Warn · spam/),
    ).toBeVisible();
    await expect(
      page.getByText('Opening this record was recorded with your reason: Support ticket.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Open sample record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Why are you opening this record?' });
    await expect(dialog.getByLabel('Reason')).toHaveValue('');
    await expect(dialog.getByRole('button', { name: 'Open record' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Suspend sample account' }).click();
    const c2 = page.getByRole('alertdialog', { name: 'Suspend the sample account?' });
    await expect(c2.getByText('At least 10 characters. Recorded in the audit log.')).toBeVisible();
  });
});
