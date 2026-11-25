import { mkdirSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * G-16: two browsers on one canvas against the stub, which runs the real realtime service in its own
 * process with an in-memory store (STUB_CANVAS, TEST FIXTURES only), with CANVAS_E2E=on. An edit in
 * one shows in the other without a refresh, with the other person's face and the "Live" chip;
 * stopping the service shows "Live editing paused" and edits still save; starting it again goes back
 * to Live. Screenshots at 1280, 768 and 375 px to G16_SHOTS.
 */
const on = process.env.CANVAS_E2E === 'on';
const SHOTS = process.env.G16_SHOTS;
const BASE = 'http://localhost:3000';
const STUB = 'http://127.0.0.1:4100';
test.skip(!on, 'CANVAS_E2E=on only');

async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.route('**/api/v1/**', async (route) => {
    const u = new URL(route.request().url());
    const r = await route.fetch({ url: `${STUB}${u.pathname}${u.search}` });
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
  return page;
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 860 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
};

test('two people edit one canvas live; the service stops and comes back', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  test.setTimeout(120_000);
  const a = await open(await browser.newContext());
  await a.goto(`${BASE}/canvas`);
  await a.getByRole('button', { name: 'New canvas' }).click();
  await a.waitForURL(/\/canvas\/[0-9a-f-]{36}$/);
  const url = a.url();
  const b = await open(await browser.newContext());
  await b.goto(url);
  for (const p of [a, b]) {
    await expect(p.getByTestId('canvas-stage')).toHaveAttribute('data-ready', 'true');
    await expect(p.getByTestId('canvas-live').getByRole('status')).toHaveText(/^\s*Live$/, {
      timeout: 15_000,
    });
  }
  // A draws a frame and a sticky; B sees both without a refresh, and sees A's face.
  const sa = a.getByTestId('canvas-stage');
  await sa.focus();
  await a.keyboard.press('f');
  await sa.click({ position: { x: 80, y: 80 } });
  await sa.focus();
  await a.keyboard.press('r');
  await sa.click({ position: { x: 300, y: 300 } });
  await expect(b.locator('aside[aria-label="Outline"] li')).toHaveCount(2, { timeout: 10_000 });
  await sa.hover({ position: { x: 500, y: 400 } });
  await expect(b.getByTestId('canvas-live').locator('[title]')).toHaveCount(1);
  await shot(b, 'live');

  // The service stops: both say live editing is paused, and A's edit still saves.
  await (await fetch(`${STUB}/e2e/realtime/stop`, { method: 'POST' })).json();
  await expect(a.getByTestId('canvas-live')).toContainText('Live editing paused', {
    timeout: 15_000,
  });
  await sa.focus();
  await a.keyboard.press('n');
  await sa.click({ position: { x: 600, y: 200 } });
  await a.getByLabel('Edit text').fill('Saved anyway');
  await a.getByRole('heading', { level: 2, name: 'Outline' }).click();
  await expect(a.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible({
    timeout: 10_000,
  });
  await shot(a, 'paused');

  // It comes back: Live again, and the paused edit reaches B.
  await (await fetch(`${STUB}/e2e/realtime/start`, { method: 'POST' })).json();
  await expect(a.getByTestId('canvas-live').getByRole('status')).toHaveText(/^\s*Live$/, {
    timeout: 30_000,
  });
  await b.reload();
  await expect(b.locator('aside[aria-label="Outline"] li')).toHaveCount(3, { timeout: 15_000 });
});
