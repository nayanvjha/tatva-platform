import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-120 walk in a real browser: the checks in plain words at 1440 by 900, 768 by 1024 and 375 by
// 812 (project plan-checks-simple). A one-floor 3 bedroom home on a 40 by 50 ft plot is described
// and design A is chosen; the pill opens "Checks on your design" with the screening line; a card
// is read; "Show on plan" closes the list and outlines the place on the plan; "Why?" opens the
// rule-table explanation. axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation on
// the open list at each width; no rule id shows; nothing scrolls sideways. Run with all three
// switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-checks-simple
// Screenshots go to the BF-120 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_CHECKS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-120';
const SCREENING = 'This is a screening check, not a building approval.';
const RULE_ID = /\b(?:PL|RM|VR)-[A-Z0-9]+(?:-\d+)?\b/;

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

/** Opens the list, reads it, shows a card on the plan, then opens "Why?" on it. */
async function walk(page: Page, tag: string) {
  const pill = page.getByTestId('checks-pill');
  await expect(pill).toBeVisible();
  await pill.click();
  const list = dialog(page).getByTestId('checks-list');
  await expect(list).toBeVisible();
  await expect(dialog(page).getByRole('heading', { name: 'Checks on your design' })).toBeVisible();
  await expect(list.locator('p').first()).toHaveText(SCREENING);
  const text = await list.innerText();
  expect(text).not.toMatch(RULE_ID);
  expect(text).not.toMatch(/\b(?:Error|Warning|basis)\b/);
  // A card that can be shown on the plan: a region with a heading and the four labels.
  const card = list
    .getByTestId('finding-card')
    .filter({ has: page.getByRole('button', { name: 'Show on plan' }) })
    .first();
  await expect(card).toBeVisible();
  for (const label of ['Where', 'Why it matters', 'What you can do'])
    await expect(card.getByText(label, { exact: true })).toBeVisible();
  await expect(card.getByText(SCREENING)).toBeVisible();
  const show = card.getByRole('button', { name: 'Show on plan' });
  const box = (await show.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await serious(page, `checks ${tag}`);
  expect(await noSidewaysScroll(page)).toBe(true);
  await shot(page, `checks-${tag}.png`);
  await show.click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId('plan-highlight')).toBeAttached();
  await shot(page, `show-on-plan-${tag}.png`);

  // "Why?" on the same kind of card opens the rule-table explanation, without a rule id.
  await pill.click();
  const again = dialog(page)
    .getByTestId('finding-card')
    .filter({ has: page.getByRole('button', { name: 'Show on plan' }) })
    .first();
  await again.getByRole('button', { name: /^Why\?/ }).click();
  const why = again.getByRole('region');
  await expect(why).toContainText("From Tatva's rule table");
  expect(await why.innerText()).not.toMatch(RULE_ID);
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toHaveCount(0);
}

test.describe('Checks in plain words (BF-120)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('pill, list, card, Show on plan and Why? at three widths', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    await walk(page, '1440');
    await page.setViewportSize({ width: 768, height: 1024 });
    await walk(page, '768');
    await page.setViewportSize({ width: 375, height: 812 });
    await walk(page, '375');
  });
});
