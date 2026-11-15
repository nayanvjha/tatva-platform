import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-121 walk in a real browser (project plan-rule-provenance): a one-floor 3 bedroom home on a
// 40 by 50 ft plot is described; the optional city question is answered with a city Tatva has no
// checked rules for ("Testpur"), and Tatva says it keeps the national guidance; design A is
// chosen; the checks list shows "Rules used for these checks" above the cards, with the room
// sizes line naming the Haryana Building Code 2017; on a phone the card folds to one line with
// "Show details". axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation at 1440 and
// 375 px; nothing scrolls sideways. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-rule-provenance
// Screenshots go to the BF-121 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_RULES_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-121';
const SCREENING = 'This is a screening check, not a building approval.';
const NO_MATCH =
  'We do not have checked rules for Testpur yet, so we use the national guidance. Your local authority has the final word.';
const ROOMS =
  'Room sizes: Haryana Building Code 2017. Used for every city until Tatva has checked rules for yours.';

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

const dialog = (page: Page) => page.locator('dialog[open]');

test.describe('Rule provenance (BF-121)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('city question with an unknown city, then the rules card at 1440 and 375 px', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });

    await page
      .getByRole('textbox', { name: 'Describe your home in your own words' })
      .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing, no vastu');
    await page.getByRole('button', { name: 'Start my design' }).click();
    await page.getByRole('button', { name: 'One floor', exact: true }).click();

    // The optional city question: "Make my designs" is already offered beside it.
    const log = page.getByRole('log');
    await expect(log.getByText('Which city is your plot in?', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Make my designs', exact: true })).toBeVisible();
    await serious(page, 'city question');
    await shot(page, 'city-question-1440.png');
    await page.getByRole('button', { name: 'Type the city', exact: true }).click();
    await page.getByRole('textbox', { name: 'Your answer' }).fill('Testpur');
    await page.getByRole('button', { name: 'Use this answer' }).click();
    await expect(log).toContainText(NO_MATCH);
    await expect(log).toContainText('Your answer: Testpur');

    await page.getByRole('button', { name: 'Make my designs', exact: true }).click();
    await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
    const choose = page.getByRole('button', { name: 'Choose design A' });
    await expect(choose).toBeVisible({ timeout: 120_000 });
    await choose.click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });

    // The checks list: the screening line first, then the rules card above the cards.
    await page.getByTestId('checks-pill').click();
    const list = dialog(page).getByTestId('checks-list');
    await expect(list.locator('p').first()).toHaveText(SCREENING);
    const card = list.getByTestId('rule-set-card');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Rules used for these checks' })).toBeVisible();
    await expect(card).toContainText(
      "Plot limits: National guidance: Model Building Bye-Laws 2016. This is a national model, not your city's own rules.",
    );
    await expect(card).toContainText(NO_MATCH);
    await expect(card).toContainText(ROOMS);
    await expect(card).toContainText('Source checked');
    await expect(card.getByRole('button', { name: 'Show details' })).toBeHidden();
    await serious(page, 'rules 1440');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, 'rules-1440.png');
    await dialog(page).getByRole('button', { name: 'Close' }).click();

    // Phone: one line and "Show details".
    await page.setViewportSize({ width: 375, height: 812 });
    await page.getByTestId('checks-pill').click();
    const phoneCard = dialog(page).getByTestId('rule-set-card');
    await expect(phoneCard).toContainText('Rules: national guidance');
    await expect(phoneCard.getByText(ROOMS)).toBeHidden();
    await serious(page, 'rules 375 folded');
    await shot(page, 'rules-375.png');
    await phoneCard.getByRole('button', { name: 'Show details' }).click();
    await expect(phoneCard.getByText(ROOMS)).toBeVisible();
    await serious(page, 'rules 375 open');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, 'rules-375-details.png');
  });
});
