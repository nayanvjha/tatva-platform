import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
/** The portfolio photo's file id in stub-api.ts (`id(31)`). */
const PHOTO = '00000000-0000-4000-8000-000000000031';

// The queue comes from the stub API (stub-api.ts); the decision and its portfolio effects are
// covered by apps/api/test/admin-files.e2e.test.ts.
test.describe('Image review (D-RW-04, D-P6-26)', () => {
  test('a portfolio photo names its project and status; a profile image does not', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/images`);
    await expect(page.getByRole('heading', { level: 1, name: 'Image review' })).toBeVisible();
    await expect(page.getByText('2 waiting')).toBeVisible();
    const table = page.getByRole('table', { name: 'Images waiting for review, oldest first' });
    const photo = table.getByRole('row', { name: /Portfolio photo.*Kitchen in Sector 56.*Draft/ });
    await expect(photo).toBeVisible();
    await expect(photo.getByRole('link')).toHaveCount(0);
    const cover = table.getByRole('row', { name: /Profile image.*Asha Rao/ });
    await expect(cover).toBeVisible();
    await expect(cover.getByText('Draft')).toHaveCount(0);
  });

  test('the review dialog shows the project line above the image', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.route(`**/api/v1/admin/files/${PHOTO}`, (route) =>
      route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }),
    );
    await page.goto(`${ADMIN}/images`);
    await page
      .getByRole('button', { name: 'Review portfolio photo from Sharma Woodworks' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Approve this image?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Kitchen in Sector 56')).toBeVisible();
    await expect(dialog.getByText('Draft')).toBeVisible();
    await expect(
      dialog.getByText("We couldn't load the image. Close and try again."),
    ).toBeVisible();
  });

  test('Support sees the queue with the decision control disabled', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/images`);
    const review = page.getByRole('button', {
      name: 'Review portfolio photo from Sharma Woodworks',
    });
    await expect(review).toHaveAttribute('aria-disabled', 'true');
    await expect(
      page.getByRole('row', { name: /Portfolio photo.*Kitchen in Sector 56.*Draft/ }),
    ).toBeVisible();
  });
});
