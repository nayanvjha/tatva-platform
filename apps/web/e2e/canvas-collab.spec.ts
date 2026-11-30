import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * G-15: canvas comments, versions, export and share against the stub (STUB_CANVAS, TEST FIXTURES
 * only), with CANVAS_E2E=on. A comment pin with C, a reply, resolve; a named version; an export to a
 * download link; a share link shown once. Screenshots of the four surfaces at 1280, 768 and 375 px to
 * G15_SHOTS.
 */
const on = process.env.CANVAS_E2E === 'on';
const SHOTS = process.env.G15_SHOTS;
const BASE = 'http://localhost:3000';
test.skip(!on, 'CANVAS_E2E=on only');

test.beforeEach(async ({ context, page }) => {
  await page.route('**/api/v1/**', async (route) => {
    const u = new URL(route.request().url());
    const r = await route.fetch({ url: `http://127.0.0.1:4100${u.pathname}${u.search}` });
    await route.fulfill({ response: r });
  });
  await context.addCookies([
    {
      name: '__Host-tatva_member',
      value: 'e2e-canvas',
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 860 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};

test('comments, versions, export and share', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  test.setTimeout(120_000);
  await page.goto(`${BASE}/canvas`);
  await page.getByRole('button', { name: 'New canvas' }).click();
  await page.waitForURL(/\/canvas\/[0-9a-f-]{36}$/);
  const stage = page.getByTestId('canvas-stage');
  await expect(stage).toHaveAttribute('data-ready', 'true');
  await stage.focus();
  await page.keyboard.press('f');
  await stage.click({ position: { x: 60, y: 60 } });
  // W0.07: the canvas run also starts the realtime service (G-16), so a change is saved live; the
  // save path's plain "Saved" is checked in canvas-realtime.spec.ts with the service stopped.
  await expect(page.getByRole('status').filter({ hasText: /^Saved live$/ })).toBeVisible({
    timeout: 10_000,
  });

  // Comments: C, click, write, post; reply; resolve.
  await stage.focus();
  await page.keyboard.press('c');
  await stage.click({ position: { x: 400, y: 300 } });
  const panel = page.getByTestId('comments-panel');
  await panel.getByLabel('Comment on the selected item').fill('Can the rug be lighter?');
  await panel.getByRole('checkbox', { name: 'Ravi' }).check();
  await panel.getByRole('button', { name: 'Post' }).click();
  await expect(panel.getByTestId('thread')).toContainText('Can the rug be lighter?');
  await panel.getByLabel('Reply to pin 1').fill('Yes, a shade lighter.');
  await panel.getByLabel('Reply to pin 1').press('Enter');
  await expect(panel.getByTestId('thread')).toContainText('Yes, a shade lighter.');
  await shot(page, 'comments-panel');
  await panel.getByRole('button', { name: 'Resolve' }).click();
  await expect(panel.getByRole('tab', { name: /Resolved \(1\)/ })).toBeVisible();

  // Versions: save one with a name.
  await page.getByTestId('canvas-versions').click();
  const versions = page.getByTestId('versions-panel');
  await versions.getByLabel('Name (optional)').fill('First idea');
  await versions.getByRole('button', { name: 'Save this version' }).click();
  await expect(versions.getByText('First idea')).toBeVisible();
  await versions.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('saved as a new version');
  await shot(page, 'versions-panel');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();

  // Export: the whole canvas as PDF, to a download link.
  await page.getByTestId('canvas-export').click();
  const dialog = page.getByTestId('export-dialog');
  await dialog.getByRole('radio', { name: 'The whole canvas' }).check();
  await dialog.getByRole('button', { name: 'Export' }).click();
  await expect(dialog.getByRole('link', { name: 'Download PDF' })).toBeVisible({ timeout: 10_000 });
  await shot(page, 'export-dialog');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // Share: a view link, shown once, listed.
  await page.getByTestId('canvas-share').click();
  const share = page.getByTestId('share-dialog');
  await share.getByRole('button', { name: 'Make a link' }).click();
  await expect(share.getByLabel('Copy it now; it is shown only once.')).toHaveValue(
    /\/shared\/canvas\//,
  );
  await expect(share.getByText(/Can view · until/)).toBeVisible();
  await shot(page, 'share-dialog');
});
