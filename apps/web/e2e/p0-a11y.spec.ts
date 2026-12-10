import { expect, type Page, test } from '@playwright/test';
import { expectNoSeriousAxe } from './ai-workspace-helpers';
import { signInStaff } from './session';

// MVP-T51: axe-core on the P0 web pages, failing on serious or critical findings (WCAG 2.0, 2.1
// and 2.2 A and AA; contrast and target size included). The P0 pages come from the P0 features in
// 02-MASTER-FEATURE-INVENTORY.md that have a web screen:
//   F-55 public pages: the front door, the professionals directory and a public profile.
//   F-06 staff sign-in: the console sign-in page.
//   F-45 people, F-46 verification queue, F-48 reports, F-52 audit log, F-53 weekly KPI.
// The homeowner's job and estimate pages (F-26, F-30) are checked inside job-decisions.spec.ts and
// job-estimate.spec.ts, which build those pages; Plan Studio (F-18) has plan-a11y.spec.ts; the
// console kit has kit-a11y.spec.ts. Runs in the default desktop and mobile projects (stub API).

const PUBLIC = 'http://localhost:3000';
const ADMIN = 'http://admin.localhost:3000';

async function settle(page: Page, url: string) {
  const res = await page.goto(url);
  expect(res?.status(), url).toBeLessThan(400);
  await expect(page.locator('main, [role="main"]').first()).toBeVisible();
  // A real page, not an empty shell or an error state: its first heading is on screen.
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}

test.describe('P0 public pages pass axe (MVP-T51)', () => {
  for (const path of ['/', '/professionals', '/professionals/rohit-bansal']) {
    test(`public ${path}`, async ({ page }) => {
      await settle(page, `${PUBLIC}${path}`);
      await expectNoSeriousAxe(page);
    });
  }

  test('console sign-in', async ({ page }) => {
    await settle(page, `${ADMIN}/login`);
    await expectNoSeriousAxe(page);
  });
});

test.describe('P0 console pages pass axe (MVP-T51)', () => {
  test.beforeEach(async ({ context }) => signInStaff(context));

  for (const path of ['/people', '/verifications', '/reports', '/audit', '/ops/kpi']) {
    test(`console ${path}`, async ({ page }) => {
      await settle(page, `${ADMIN}${path}`);
      await expectNoSeriousAxe(page);
    });
  }
});
