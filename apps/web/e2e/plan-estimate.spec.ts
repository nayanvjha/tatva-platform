import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-130 walk in a real browser: "What it takes to build your home" at 1440 by 900 and 375 by 812
// (project plan-estimate). A one-floor 3 bedroom home on a 40 by 50 ft plot is described and
// design A is chosen. At 1440 the person asks "how much will it cost?" in the conversation and the
// view opens with the rupee line first; building and interior work show apart; the budget choice
// is changed to Balanced; "Download quantities" gives the DS-056 CSV. At 375 the view opens from
// Menu as a full-height sheet with lists in place of tables. axe-core (MPL-2.0, D-DS-094) finds no
// serious or critical violation; no money shows; nothing scrolls sideways. Run with all three
// switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-estimate
// Screenshots go to the BF-130 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_ESTIMATE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-130';
const RUPEE_LINE = 'Rupee estimates arrive once rate data is approved';
const REPLY =
  'Here is what Tatva can measure today. Rupee estimates arrive once rate data is approved.';
/** Money in any form (BF-130 requirement 7): a rupee sign, Rs or INR, lakh, crore, per sq. */
const MONEY = /₹|\bRs\.?\s?\d|\bINR\b|lakh|crore|per sq|लाख|करोड़/i;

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

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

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
const conversation = (page: Page) => page.locator('section[data-layout]');

/** The checks every opening of the view shares: copy, sections, labels, no money, axe. */
async function readView(page: Page, tag: string) {
  const view = dialog(page).getByTestId('estimate-view');
  await expect(view).toBeVisible();
  await expect(
    dialog(page).getByRole('heading', { name: 'What it takes to build your home' }),
  ).toBeVisible();
  await expect(view.getByTestId('estimate-rupee-line')).toHaveText(RUPEE_LINE);
  for (const h of ['Building work', 'Interior work', 'About your home', 'What these words mean'])
    await expect(view.getByRole('heading', { name: h, exact: true })).toBeVisible();
  await expect(view.getByText('No furniture placed yet.')).toBeVisible();
  for (const label of [
    'Rule-calculated quantity:',
    'Indicative estimate:',
    'Vendor-confirmed price:',
    'Professional quotation:',
  ])
    await expect(view.getByText(label, { exact: true })).toBeVisible();
  const text = await view.innerText();
  expect(text).not.toMatch(MONEY);
  expect(text.split('Vendor-confirmed price').join('')).not.toMatch(/price/i);
  await serious(page, `estimate ${tag}`);
  expect(await noSidewaysScroll(page)).toBe(true);
}

test.describe('Honest estimate view (BF-130)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('the cost question, the budget choice, download, at 1440 and 375', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);

    // 1440: ask in words.
    const box = conversation(page).getByRole('textbox');
    await box.fill('how much will it cost?');
    await box.press('Enter');
    await readView(page, '1440');
    const view = dialog(page).getByTestId('estimate-view');
    await expect(view.locator('table').first()).toBeVisible();
    await expect(view.locator('th').first()).toHaveText('Where');
    await shot(page, 'estimate-1440.png');

    // The budget choice: Not chosen yet, then Balanced.
    const budget = view.getByTestId('estimate-budget');
    await expect(budget.locator('p')).toHaveText(
      'Your budget choice: Not chosen yet. Your choice, used later for estimates.',
    );
    await budget.getByRole('button', { name: 'Change' }).click();
    await budget.getByRole('radio', { name: 'Balanced' }).click();
    await expect(budget.locator('p')).toHaveText(
      'Your budget choice: Balanced. Your choice, used later for estimates.',
    );

    // Download quantities: the DS-056 CSV.
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      view.getByRole('button', { name: 'Download quantities' }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(/-quantities\.csv$/);
    const close = dialog(page).getByRole('button', { name: 'Close' });
    const b = (await close.boundingBox())!;
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(24);
    await close.click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(conversation(page)).toContainText(REPLY);

    // 375: from Menu, a full-height sheet with lists.
    await page.setViewportSize({ width: 375, height: 812 });
    await page
      .getByTestId('simple-top-bar')
      .getByRole('button', { name: 'Menu', exact: true })
      .click();
    await page
      .getByTestId('simple-menu')
      .getByRole('button', { name: 'What will it take to build?', exact: true })
      .click();
    await readView(page, '375');
    const phoneView = dialog(page).getByTestId('estimate-view');
    await expect(phoneView.locator('table')).toHaveCount(0);
    await expect(phoneView.getByTestId('estimate-budget').locator('p')).toHaveText(
      'Your budget choice: Balanced. Your choice, used later for estimates.',
    );
    const sheet = (await dialog(page).boundingBox())!;
    expect(sheet.width).toBeGreaterThanOrEqual(370);
    expect(sheet.height).toBeGreaterThanOrEqual(800);
    const change = (await phoneView.getByRole('button', { name: 'Change' }).boundingBox())!;
    expect(change.height).toBeGreaterThanOrEqual(44);
    await shot(page, 'estimate-375.png');
  });
});
