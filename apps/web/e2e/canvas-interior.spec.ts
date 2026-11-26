import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * G-14: the canvas interior tools against the stub (STUB_CANVAS, TEST FIXTURES only), with
 * CANVAS_E2E=on. The import panel (Catalogue and Boards tabs) places a finish swatch, a product card
 * with no price and a board swatch; a frame takes a preset from its menu; Present shows the frame
 * with the tools hidden and Escape leaves. Screenshots at 1280, 768 and 375 px to G14_SHOTS.
 */
const on = process.env.CANVAS_E2E === 'on';
const SHOTS = process.env.G14_SHOTS;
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

test('import panel, product card, swatches, preset, Present', async ({ page }, info) => {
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
  await page.getByTestId('canvas-add').click();
  const panel = page.getByTestId('import-panel');
  await expect(panel.getByRole('tab')).toHaveText([
    'Collections',
    'Studio',
    'Uploads',
    'Catalogue',
    'Plans',
    'Boards',
  ]);
  await panel.getByRole('tab', { name: 'Catalogue' }).click();
  await panel.getByRole('button', { name: /Natural oak/ }).click();
  await expect(panel.getByRole('status')).toHaveText('Natural oak added.');
  await panel.getByRole('button', { name: /Teak dining table/ }).click();
  await expect(panel.getByRole('status')).toHaveText('Teak dining table added.');
  await expect(panel).not.toContainText(/₹|price/i);
  await panel.getByRole('tab', { name: 'Boards' }).click();
  await panel.getByRole('button', { name: /Sage/ }).click();
  await expect(panel.getByRole('status')).toHaveText('Sage added.');
  await shot(page, 'import-panel');
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('aside[aria-label="Layers"] li')).toHaveCount(4);
  // The frame's menu offers the presets.
  await page
    .locator('aside[aria-label="Layers"]')
    .getByRole('button', { name: /^Frame/ })
    .first()
    .click();
  await stage.click({ position: { x: 100, y: 100 }, button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Arrange as grid' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('canvas-present').click();
  await expect(page.getByTestId('present-bar')).toContainText('Frame 1 of 1');
  await expect(page.getByRole('toolbar', { name: 'Edit' })).toBeHidden();
  await shot(page, 'present');
  await stage.focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('present-bar')).toBeHidden();
  await expect(page.getByRole('toolbar', { name: 'Edit' })).toBeVisible();
});
