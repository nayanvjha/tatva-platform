import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../src/components/plan-studio/pack/zip';

// BF-160 walk in a real browser: "Download the pack for my architect" at 1440 by 900 and 390 by
// 844 (project plan-pack). A one-floor 3 bedroom home is described and design A is chosen; "Get
// drawings" opens the Simple dialog (the pack first, then Print drawing sheets, then More file
// types); the pack downloads as one ZIP whose entries are checked; the words SVG, DXF and JSON do
// not show; axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation on the dialog; at
// 390 px the dialog fills the screen and nothing scrolls sideways. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-pack
// Screenshots go to the BF-160 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_PACK_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-160';
const PACK = 'Download the pack for my architect';
const SUCCESS = 'Pack downloaded. Send this file to your architect.';

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.querySelector('dialog[open]') ?? document.body, {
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

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** Describes the home, answers the questions and chooses design A (the BF-050 walk). */
async function chooseDesign(page: Page) {
  await page
    .getByRole('textbox', { name: 'Describe your home in your own words' })
    .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing');
  await page.getByRole('button', { name: 'Start my design' }).click();
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const answers = [
    'One floor',
    'East',
    'No parking after all',
    'No, design based on my other preferences',
  ];
  for (let i = 0; i < 8; i++) {
    if (await make.isVisible()) break;
    let clicked = false;
    for (const a of answers) {
      const b = page.getByRole('button', { name: a, exact: true });
      if ((await b.count()) && (await b.first().isVisible()) && (await b.first().isEnabled())) {
        await b.first().click();
        clicked = true;
        break;
      }
    }
    if (!clicked) await page.waitForTimeout(300);
  }
  await make.click();
  await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
  const choose = page.getByRole('button', { name: 'Choose design A' });
  await expect(choose).toBeVisible({ timeout: 120_000 });
  await choose.click();
  await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
}

const dialog = (page: Page) => page.locator('dialog[open]');
const top = (page: Page) => page.getByTestId('simple-top-bar');

/** Opens "Get drawings" from the top bar, or from "Menu" on a phone. */
async function openGetDrawings(page: Page, compact: boolean) {
  if (compact) {
    await top(page).getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByTestId('simple-menu').getByRole('button', { name: 'Get drawings' }).click();
  } else {
    await top(page).getByRole('button', { name: 'Get drawings' }).click();
  }
  await expect(dialog(page).getByTestId('get-drawings')).toBeVisible();
}

async function walk(page: Page, tag: string, compact: boolean) {
  await openGetDrawings(page, compact);
  const d = dialog(page);
  await expect(d.getByRole('heading', { name: 'Get drawings' })).toBeVisible();
  const text = await d.innerText();
  expect(text).not.toMatch(/\b(SVG|DXF|JSON)\b/i);
  expect(text.indexOf(PACK)).toBeLessThan(text.indexOf('Print drawing sheets'));
  expect(text.indexOf('Print drawing sheets')).toBeLessThan(text.indexOf('More file types'));
  await serious(page, `dialog ${tag}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (compact) {
    const box = (await d.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.height).toBeGreaterThanOrEqual(vp.height - 2);
    expect(box.width).toBeGreaterThanOrEqual(vp.width - 2);
  }
  await shot(page, `pack-dialog-${tag}.png`);

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    d.getByRole('button', { name: PACK }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/-for-architect-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(d.getByTestId('pack-status')).toContainText(SUCCESS, { timeout: 60_000 });
  const path = await download.path();
  const files = readZip(new Uint8Array(readFileSync(path))).map((e) => e.path);
  expect(files[0]).toBe('00-READ-ME-FIRST.txt');
  expect(files.some((f) => /-summary\.pdf$/.test(f))).toBe(true);
  expect(files.some((f) => /^drawings\/.+-ground-floor\.svg$/.test(f))).toBe(true);
  expect(files.some((f) => /^drawings\/.+-ground-floor\.png$/.test(f))).toBe(true);
  expect(files.some((f) => /^cad\/.+-ground-floor\.dxf$/.test(f))).toBe(true);
  expect(files.some((f) => /^project\/.+\.tatva-plan\.json$/.test(f))).toBe(true);
  expect(files.some((f) => f.startsWith('sheets/'))).toBe(false);
  await serious(page, `dialog done ${tag}`);
  await shot(page, `pack-done-${tag}.png`);

  await d.getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toHaveCount(0);
  if (!compact) await expect(top(page).getByRole('button', { name: 'Get drawings' })).toBeFocused();
  return files;
}

test.describe('Pack for my architect (BF-160)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('download the pack at 1440 and 390 px', async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    const wide = await walk(page, '1440', false);
    await page.setViewportSize({ width: 390, height: 844 });
    const narrow = await walk(page, '390', true);
    expect(narrow).toEqual(wide);
  });

  test('More file types opens the export dialog unchanged', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    await openGetDrawings(page, false);
    await dialog(page)
      .getByRole('button', { name: /More file types/ })
      .click();
    await expect(dialog(page).getByRole('heading', { name: 'Export' })).toBeVisible();
    await expect(dialog(page).getByTestId('sheets-card')).toContainText(
      'Save this plan to your account to make drawing sheets.',
    );
  });
});
