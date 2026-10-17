import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';

// The counts come from the stub API (stub-api.ts); ADM-03 itself is verification-queue.spec.ts.
test.describe('Verifications rail badge (D-P7-55, NTF-07 to NTF-09)', () => {
  test('ops see the pending count with the past 24 hours warning', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/images`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(
      page.getByRole('link', { name: 'Verifications, 3 waiting, 1 past 24 hours' }),
    ).toBeVisible();
  });

  test('support has no Verifications item and no badge', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/images`);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole('link', { name: /^Verifications/ })).toHaveCount(0);
  });
});
