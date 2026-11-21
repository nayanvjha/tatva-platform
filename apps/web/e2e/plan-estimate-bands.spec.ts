import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-131 walk in a real browser: rupee bands on "What it takes to build your home" at 1440 by 900
// and 375 by 812 (project plan-estimate-bands). The API is stubbed in the browser: GET
// /api/v1/rate-cards answers one published TEST FIXTURE card (made-up figures, from no source), as
// the server would once `features.plan_estimates` and `features.plan_estimates_display` are on.
// Bands show with their source, city and date; uncovered trades say "No rate yet. Ask for
// quotes." (EC-016, D-EC-1602); there is no total; the budget choice never changes a no-split range. A failed read
// shows "Ranges could not be loaded. Quantities are still shown." axe-core (MPL-2.0, D-DS-094)
// finds no serious or critical violation; nothing scrolls sideways. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-estimate-bands
// Screenshots go to the BF-131 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_ESTIMATE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-131';
const UNDER =
  'These ranges come from a public works rate list, not from sellers. Ask for quotations before you decide.';
const BAND =
  /^Indicative estimate: ₹[\d,]+ to ₹[\d,]+\. Source: TEST FIXTURE, not a rate, Gurugram, 1 Apr 2026\.$/;

/** TEST FIXTURE, not a rate: made-up figures for two trades, from no source. */
const CARD = {
  id: '00000000-0000-4000-8000-000000000131',
  title: 'TEST FIXTURE, not a rate',
  source_kind: 'public_works_schedule',
  source_name: 'Fixture schedule',
  source_url: 'https://example.test/fixture',
  edition: 'Fixture',
  city_slug: 'gurugram',
  city_name: 'Gurugram',
  effective_date: '2026-04-01',
  review_by: '2099-03-31',
  band_method: 'Fixture only.',
  published_at: '2026-11-16T00:00:00.000Z',
  items: [
    {
      item_code: 'FX-FLOOR',
      category: 'flooring',
      description: 'TEST FIXTURE',
      unit: 'sq_m',
      budget_band: null,
      low_paise: 10000,
      high_paise: 15000,
      notes: '',
    },
    {
      item_code: 'FX-DOOR',
      category: 'doors',
      description: 'TEST FIXTURE',
      unit: 'nos',
      budget_band: null,
      low_paise: 100000,
      high_paise: 200000,
      notes: '',
    },
  ],
};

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

async function openView(page: Page) {
  const box = page.locator('section[data-layout]').getByRole('textbox');
  await box.fill('how much will it cost?');
  await box.press('Enter');
  const view = dialog(page).getByTestId('estimate-view');
  await expect(view).toBeVisible();
  return view;
}

test.describe('Rupee bands on the estimate view (BF-131)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('bands with sources, no total, at 1440 and 375', async ({ page }) => {
    test.setTimeout(240_000);
    await page.route(/\/api\/v1\/rate-cards/, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [CARD] }),
      }),
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);

    const view = await openView(page);
    await expect(view.getByText(UNDER)).toBeVisible();
    await expect(view.getByTestId('estimate-rupee-line')).toHaveCount(0);
    const bands = view.getByTestId('estimate-band');
    await expect(bands.first()).toBeVisible();
    const n = await bands.count();
    expect(n).toBeGreaterThan(1);
    const before: string[] = [];
    for (let i = 0; i < n; i++) {
      const shown = (await bands.nth(i).locator('[aria-hidden="true"]').innerText()).trim();
      expect(shown).toMatch(BAND);
      before.push(shown);
      await expect(bands.nth(i)).toContainText(
        'This range does not change with your budget choice.',
      );
    }
    await expect(view.getByTestId('estimate-no-rate').first()).toHaveText(
      'No rate yet. Ask for quotes.',
    );
    const text = await view.innerText();
    expect(text).not.toMatch(/\btotal\b|cost will be|book now/i);
    expect(text.split('Vendor-confirmed price').join('')).not.toMatch(/price/i);
    await serious(page, 'bands 1440');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, 'bands-1440.png');

    // The budget choice never changes a no-split range.
    const budget = view.getByTestId('estimate-budget');
    await budget.getByRole('button', { name: 'Change' }).click();
    await budget.getByRole('radio', { name: 'Premium' }).click();
    const after: string[] = [];
    for (let i = 0; i < n; i++)
      after.push((await bands.nth(i).locator('[aria-hidden="true"]').innerText()).trim());
    expect(after).toEqual(before);

    // 375: a full-height sheet; the bands wrap under the line and each range stays on one line.
    await dialog(page).getByRole('button', { name: 'Close' }).click();
    await page.setViewportSize({ width: 375, height: 812 });
    await page
      .getByTestId('simple-top-bar')
      .getByRole('button', { name: 'Menu', exact: true })
      .click();
    await page
      .getByTestId('simple-menu')
      .getByRole('button', { name: 'What will it take to build?', exact: true })
      .click();
    const phone = dialog(page).getByTestId('estimate-view');
    await expect(phone.getByTestId('estimate-band').first()).toBeVisible();
    await expect(phone.locator('table')).toHaveCount(0);
    const range = phone.getByTestId('estimate-band').first().locator('span[aria-hidden] > span');
    const box = (await range.boundingBox())!;
    const lineHeight = await range.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect(box.height).toBeLessThanOrEqual(lineHeight * 1.5);
    await serious(page, 'bands 375');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, 'bands-375.png');
  });

  test('a failed read keeps the quantities and says so', async ({ page }) => {
    test.setTimeout(240_000);
    await page.route(/\/api\/v1\/rate-cards/, (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    const view = await openView(page);
    await expect(view.getByTestId('estimate-bands-error')).toHaveText(
      'Ranges could not be loaded. Quantities are still shown.',
    );
    await expect(view.getByTestId('estimate-rupee-line')).toBeVisible();
    await expect(view.getByTestId('estimate-band')).toHaveCount(0);
    expect(await view.innerText()).not.toMatch(/₹/);
  });
});
