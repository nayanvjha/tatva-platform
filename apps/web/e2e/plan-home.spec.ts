import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-012 walk in a real browser: the Simple home screen "What would you like to build?" and the
// examples page, on a laptop (1440 by 900, project plan-home) and a phone (Pixel 7, project
// plan-home-phone). It runs axe-core (MPL-2.0, D-DS-094) for serious or critical violations,
// fills the ask box from a chip, hands the words to the wizard's Describe step, opens an example
// in the editor, and checks that nothing scrolls sideways at phone width. Not part of the default
// run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-home --project=plan-home-phone
// Screenshots go to the BF-012 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_HOME_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-012';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Document, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
  });
  const bad = result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${label}: ${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`,
    );
  expect(bad).toEqual([]);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const phone = (name: string) => name.endsWith('-phone');

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name), fullPage: true });
}

const askBox = (page: Page) =>
  page.getByRole('textbox', { name: 'Describe your home in your own words' });

test.describe('Simple home screen (BF-012)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
  });

  test('asks one question; a chip fills the box; the words reach "Describe your home"', async ({
    page,
  }, info) => {
    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1).toHaveText('What would you like to build?');
    await expect(askBox(page)).toBeFocused();
    for (const name of ['Upload a plan I have', 'Other ways to start'])
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'See examples' })).toBeVisible();
    // Nothing saved yet, so no "Continue my design".
    await expect(page.getByRole('button', { name: 'Continue my design' })).toHaveCount(0);
    await expect(page.getByText(/\bAI\b/)).toHaveCount(0);
    await serious(page, 'home');

    if (phone(info.project.name)) {
      await page.setViewportSize({ width: 375, height: 812 });
      expect(await noSidewaysScroll(page)).toBe(true);
      // The heading takes two lines at most.
      const lines = await h1.evaluate((el) => {
        const lh = parseFloat(getComputedStyle(el).lineHeight);
        return Math.round(el.getBoundingClientRect().height / lh);
      });
      expect(lines).toBeLessThanOrEqual(2);
      await shot(page, 'home-375.png');
      await page.setViewportSize({ width: 412, height: 915 });
    } else await shot(page, 'home-1440.png');

    // Empty submit: the error, and nothing opens.
    await page.getByRole('button', { name: 'Start my design' }).click();
    await expect(page.locator('main').getByRole('alert')).toHaveText(
      'Please describe your home first, or tap one of the examples.',
    );
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    if (!phone(info.project.name)) await shot(page, 'home-error-1440.png');

    const chip = 'A two-floor house on a 30 by 40 feet plot, east facing';
    await page.getByRole('button', { name: chip }).click();
    await expect(askBox(page)).toHaveValue(chip);
    await expect(askBox(page)).toBeFocused();
    await page.getByRole('button', { name: 'Start my design' }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByText('1. Describe')).toBeVisible();
    await expect(dialog.locator('textarea')).toHaveValue(chip);
    if (!phone(info.project.name)) await shot(page, 'handoff-1440.png');
  });

  test('"Other ways to start" keeps the PS-1 starts one click away', async ({ page }) => {
    await page.getByRole('button', { name: 'Other ways to start' }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog.getByRole('heading', { name: 'Start a plan' })).toBeVisible();
    for (const name of [/^Generate/, /^Upload/, /^Blank/, /^Open a Tatva plan file$/])
      await expect(dialog.getByRole('button', { name })).toBeVisible();
  });
});

test.describe('Example homes (BF-012)', () => {
  test('three labelled examples; "Start from this example" opens the editor', async ({
    page,
  }, info) => {
    await page.goto(`${BASE}/studio/plan/examples`, { waitUntil: 'load' });
    await expect(page).toHaveTitle('Example homes | Tatva');
    const start = page.getByRole('button', { name: /^Start from this example/ });
    await expect(start).toHaveCount(3, { timeout: 60_000 });
    await expect(
      page.getByText(
        "Example home, made by Tatva's layout engine from the brief shown. Not a real project.",
      ),
    ).toHaveCount(3);
    await expect(page.getByText('One example could not be made on this device.')).toHaveCount(0);
    await expect(page.getByText(/\bAI\b/)).toHaveCount(0);
    await serious(page, 'examples');
    if (phone(info.project.name)) {
      await page.setViewportSize({ width: 375, height: 812 });
      expect(await noSidewaysScroll(page)).toBe(true);
      await shot(page, 'examples-375.png');
      await page.setViewportSize({ width: 412, height: 915 });
    } else await shot(page, 'examples-1440.png');

    await start.first().click();
    await expect(page.locator('svg[role="application"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('textbox', { name: 'Plan name' })).toHaveValue(
      'Example: 2BHK flat',
    );
    // Only the plan id was in the address, and it is gone once opened.
    expect(new URL(page.url()).search).toBe('');
    if (phone(info.project.name)) expect(await noSidewaysScroll(page)).toBe(true);

    // Back home, the example is a saved design under "Continue my design".
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await expect(page.getByRole('button', { name: 'Open Example: 2BHK flat' })).toBeVisible();
    await serious(page, 'home with a saved design');
    if (!phone(info.project.name)) await shot(page, 'home-continue-1440.png');
  });
});
