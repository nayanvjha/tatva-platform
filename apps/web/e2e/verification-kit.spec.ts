import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const KIT = 'http://admin.localhost:3000/kit';

// The P7 console parts on the local kit page (phase 2.4). Accessibility is checked by role,
// name, state and keyboard: skip link (A11Y-37), sort arrow (A11Y-38), focus order in dialogs,
// live regions. ADM-03 and ADM-24 themselves are covered in phase 2.7.
test.describe('verification kit (P7 phase 2.4)', () => {
  // The kit page draws every console part at once; under a fully parallel run its first load
  // can pass 30 seconds on this machine.
  test.describe.configure({ timeout: 90_000 });
  test.beforeEach(async ({ context, page }) => {
    await signInStaff(context);
    await page.goto(KIT);
  });

  test('skip link is the first stop and moves focus to the content (A11Y-37)', async ({ page }) => {
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await expect(skip).toHaveAttribute('href', '#content');
    await expect(page.locator('#content')).toHaveCount(1);
  });

  test('the queue sorts by waiting with the arrow that matches aria-sort (A11Y-38)', async ({
    page,
  }) => {
    const table = page.getByRole('table', { name: /Verification cases, pending, oldest first/ });
    const waiting = table.getByRole('columnheader', { name: 'Waiting' });
    await expect(waiting).toHaveAttribute('aria-sort', 'ascending');
    await expect(waiting.locator('svg[data-icon="arrow-up"]')).toHaveCount(1);
    await expect(table.getByRole('link', { name: 'Sample studio one' })).toBeVisible();
    await expect(table.getByText('Possible duplicate')).toBeVisible();
    await expect(table.getByText('Past 24 h')).toHaveCount(2);
  });

  test('the age shows its exact time on keyboard focus', async ({ page }) => {
    const age = page
      .getByRole('table', { name: /Verification cases/ })
      .locator('span[tabindex="0"]')
      .first();
    await expect(age).toContainText('31 h');
    await age.focus();
    await expect(page.getByRole('tooltip', { name: /^Submitted / }).first()).toBeVisible();
  });

  test('viewer: zoom in steps of 25, rotate, next document, full size closes back to its button', async ({
    page,
  }) => {
    const viewer = page.getByRole('region', { name: 'Viewer' }).first();
    await expect(viewer.getByText('Photo ID', { exact: true })).toBeVisible();
    await expect(viewer.getByText('1 of 2', { exact: true })).toBeVisible();
    await expect(viewer.getByRole('button', { name: 'Previous document' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await viewer.getByRole('button', { name: 'Zoom in' }).click();
    await expect(viewer.getByText('125%')).toBeVisible();
    await viewer.getByRole('button', { name: 'Fit' }).click();
    await expect(viewer.getByText('100%')).toBeVisible();
    await viewer.getByRole('button', { name: 'Rotate 90 degrees clockwise' }).click();
    await viewer.getByRole('button', { name: 'Next document' }).click();
    await expect(viewer.getByText('Business proof: GST certificate')).toBeVisible();
    await expect(viewer.getByText('Replaced Sat 3 Oct 2026')).toBeVisible();
    await expect(
      viewer.getByText('Each time you open a document it is recorded with your name and reason.'),
    ).toBeVisible();
    const open = viewer.getByRole('button', { name: 'Open full size' });
    await open.click();
    const full = page.getByRole('dialog', { name: /full size/ });
    await expect(full).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(full).toBeHidden();
    await expect(open).toBeFocused();
  });

  test('viewer keys: + zooms and ] moves to the next document', async ({ page }) => {
    const viewer = page.getByRole('region', { name: 'Viewer' }).first();
    await viewer.getByRole('group', { name: /Photo ID, 1 of 2/ }).focus();
    await page.keyboard.press('+');
    await expect(viewer.getByText('125%')).toBeVisible();
    await page.keyboard.press(']');
    await expect(viewer.getByText('2 of 2', { exact: true })).toBeVisible();
    await expect(viewer.getByText('100%')).toBeVisible();
  });

  test('per-document decision: reason required, the sentence shown, then saved', async ({
    page,
  }) => {
    const ctl = page.getByRole('group', { name: 'Photo ID decision' });
    await ctl.getByRole('radio', { name: /Needs a new copy/ }).check();
    await ctl.getByRole('button', { name: 'Save' }).click();
    await expect(ctl.getByText('Choose a reason.')).toBeVisible();
    await ctl.getByLabel('Reason (required)').selectOption({ label: 'Unreadable' });
    await expect(
      ctl.getByText(
        'We could not read this document. Upload a clear photo or PDF showing all four corners.',
      ),
    ).toBeVisible();
    await ctl.getByRole('button', { name: 'Save' }).click();
    await expect(ctl.getByRole('status')).toHaveText('Saved 11:48 am.');
  });

  test('Aadhaar not masked fixes the outcome and the note', async ({ page }) => {
    const ctl = page.getByRole('group', { name: 'Photo ID decision' });
    await ctl.getByRole('radio', { name: /Needs a new copy/ }).check();
    await ctl.getByLabel('Reason (required)').selectOption({ label: 'Aadhaar not masked' });
    await expect(
      ctl.getByText("An Aadhaar image showing the full number can't be accepted yet."),
    ).toBeVisible();
    await expect(ctl.getByRole('radio', { name: /Not accepted/ })).toBeDisabled();
    await expect(ctl.getByLabel('Note: the professional will read this')).toHaveValue(
      'Upload a masked Aadhaar showing only the last 4 digits.',
    );
  });

  test('a blocked file offers only "Needs a new copy"', async ({ page }) => {
    const ctl = page.getByRole('group', { name: 'Business proof: GST certificate decision' });
    await expect(ctl.getByRole('radio', { name: /^Accept/ })).toBeDisabled();
    await expect(ctl.getByRole('radio', { name: /Needs a new copy/ })).toBeChecked();
    await expect(ctl.getByLabel('Reason (required)')).toBeDisabled();
  });

  test('reveal: the reason dialog, the number with Hide, and Hide forgets it', async ({ page }) => {
    await page.getByRole('button', { name: 'Show phone' }).first().click();
    const dialog = page.getByRole('dialog', { name: "Show this reference's phone number?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Reason')).toHaveValue('Reference call');
    await dialog.getByLabel('Reason').selectOption('Incident');
    // aria-disabled buttons stay pressable and say what is missing (onInactiveClick).
    await dialog.getByRole('button', { name: 'Show phone' }).click({ force: true });
    await expect(dialog.getByText('Add a ticket or case reference for this reason.')).toBeVisible();
    await dialog.getByLabel('Reference', { exact: true }).fill('INC-1');
    await dialog.getByRole('button', { name: 'Show phone' }).click();
    await expect(page.getByText('+91 00000 04410')).toBeVisible();
    await page.getByRole('button', { name: 'Hide' }).click();
    await expect(page.getByText('+91 00000 04410')).toHaveCount(0);
  });

  test('decision bar: a status region and the disabled reasons', async ({ page }) => {
    const bars = page.getByRole('region', { name: 'Decision' });
    await expect(bars.first().getByRole('status')).toContainText(
      '2 of 2 documents accepted · 2 of 2 references confirmed · COA: match',
    );
    await expect(
      bars.nth(2).getByText('Record a COA match before you verify an architect.'),
    ).toBeVisible();
    await expect(bars.nth(2).getByRole('button', { name: 'Verify' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await bars.first().getByRole('button', { name: 'Request more' }).focus();
    await expect(
      bars.first().getByText('Mark at least one item as needing action before you request more.'),
    ).toBeVisible();
  });

  test('verify asks for a reason; reject is an alertdialog that focuses Cancel', async ({
    page,
  }) => {
    const bar = page.getByRole('region', { name: 'Decision' }).first();
    await bar.getByRole('button', { name: 'Verify' }).click();
    const verify = page.getByRole('dialog', { name: 'Verify Sample architect two?' });
    await expect(verify).toBeVisible();
    await verify.getByRole('button', { name: 'Verify professional' }).click({ force: true });
    await expect(verify.getByText('Add a reason.')).toBeVisible();
    await verify.getByLabel('Reason').fill('All checks done against the documents.');
    await verify.getByRole('button', { name: 'Verify professional' }).click();
    await expect(
      verify.getByText("We couldn't save the decision. Nothing was changed. Try again."),
    ).toBeVisible();
    await expect(verify.getByLabel('Reason')).toHaveValue('All checks done against the documents.');
    await verify.getByRole('button', { name: 'Cancel' }).click();
    await bar.getByRole('button', { name: 'Reject' }).click();
    const reject = page.getByRole('alertdialog', { name: 'Reject this application?' });
    await expect(reject.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await reject.getByRole('button', { name: 'Reject application' }).click({ force: true });
    await expect(reject.getByText('Choose a reason.')).toBeVisible();
    await expect(reject.getByText('Add a note. The professional will see it.')).toBeVisible();
    await expect(reject.getByText('Add at least 10 characters.')).toBeVisible();
  });

  test('the preview side panel closes with Escape back to its opener', async ({ page }) => {
    const open = page.getByRole('button', { name: 'Preview public profile' });
    await open.click();
    const panel = page.getByRole('dialog', { name: 'Public profile preview' });
    await expect(panel).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(open).toBeFocused();
  });
});
