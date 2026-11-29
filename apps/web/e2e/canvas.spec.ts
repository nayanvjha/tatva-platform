import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * G-13: the Creative Canvas on the web against the stub (STUB_CANVAS, TEST FIXTURES only). Runs with
 * CANVAS_E2E=on. List, new canvas, tools by key and rail, undo, shortcut sheet, context menu, saving;
 * screenshots at 1280, 768 and 375 px to G13_SHOTS; a performance pass on a 2,000-element document.
 */
const on = process.env.CANVAS_E2E === 'on';
const SHOTS = process.env.G13_SHOTS;
const BASE = 'http://localhost:3000';
const PERF = '00000000-0000-4000-8000-00000000c0de';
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

test('list, new canvas, draw with keys and the rail, undo, shortcuts, menu, saved', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  test.setTimeout(120_000);
  await page.goto(`${BASE}/canvas`);
  await expect(page.getByRole('heading', { level: 1, name: 'Canvas' })).toBeVisible();
  await shot(page, 'list');
  await page.getByRole('button', { name: 'New canvas' }).click();
  await page.waitForURL(/\/canvas\/[0-9a-f-]{36}$/);
  const stage = page.getByTestId('canvas-stage');
  await expect(stage).toHaveAttribute('data-ready', 'true');
  await expect(page.getByText('Nothing here yet.')).toBeVisible();
  await shot(page, 'empty');
  await stage.focus();
  await page.keyboard.press('f');
  await stage.click({ position: { x: 80, y: 80 } });
  await page.keyboard.press('r');
  await stage.click({ position: { x: 200, y: 200 } });
  await page.getByRole('button', { name: 'Sticky note (N)' }).click();
  await stage.click({ position: { x: 500, y: 150 } });
  await page.getByLabel('Edit text').fill('Brass handles');
  await page.getByRole('heading', { level: 2, name: 'Layers' }).click();
  await expect(page.locator('aside[aria-label="Layers"] li')).toHaveCount(3);
  // W0.07: the canvas run also starts the realtime service (G-16), so a change is saved live; the
  // save path's plain "Saved" is checked in canvas-realtime.spec.ts with the service stopped.
  await expect(page.getByRole('status').filter({ hasText: /^Saved live$/ })).toBeVisible({
    timeout: 10_000,
  });
  // Layers list top to bottom: sticky, rectangle, frame. Select the rectangle.
  await page.locator('aside[aria-label="Layers"] li').nth(1).getByRole('button').first().click();
  await shot(page, 'selection');
  await stage.focus();
  await page.keyboard.press('Control+z');
  await expect(page.locator('aside[aria-label="Layers"] li').first()).toBeVisible();
  await page.keyboard.press('Shift+?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await shot(page, 'shortcuts');
  await page.getByRole('button', { name: 'Close' }).click();
  await stage.click({ position: { x: 700, y: 500 }, button: 'right' });
  await expect(page.getByRole('menu', { name: 'Canvas menu' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Edit in Studio|Animate/ })).toHaveCount(0);
});

test('performance: pan and zoom a 2,000-element document (frames per second recorded)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  test.setTimeout(120_000);
  await page.goto(`${BASE}/canvas/${PERF}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Large board' })).toBeVisible();
  const stage = page.getByTestId('canvas-stage');
  await stage.hover();
  const fps = async (action: () => Promise<void>) => {
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number; __stop: boolean };
      w.__frames = 0;
      w.__stop = false;
      const tick = () => {
        w.__frames += 1;
        if (!w.__stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const t0 = Date.now();
    await action();
    const ms = Date.now() - t0;
    const frames = await page.evaluate(() => {
      const w = window as unknown as { __frames: number; __stop: boolean };
      w.__stop = true;
      return w.__frames;
    });
    return Math.round((frames / ms) * 1000);
  };
  const pan = await fps(async () => {
    for (let i = 0; i < 40; i++) await page.mouse.wheel(30, 20);
  });
  const zoom = await fps(async () => {
    await page.keyboard.down('Control');
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, i < 10 ? -100 : 100);
    await page.keyboard.up('Control');
  });
  test.info().annotations.push({
    type: 'g13_perf',
    description: JSON.stringify({ elements: 2000, pan_fps: pan, zoom_fps: zoom }),
  });
  process.stdout.write(
    `${JSON.stringify({ g13_perf: { elements: 2000, pan_fps: pan, zoom_fps: zoom } })}\n`,
  );
  expect(pan).toBeGreaterThan(0);
});
