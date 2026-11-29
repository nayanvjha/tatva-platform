import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-050 walk in a real browser: option cards, compare and cannot fit, at 1440 px (project
// plan-simple-options) and 375 px (plan-simple-options-phone). A one-floor 3 bedroom home on a
// 40 by 50 ft plot is described, confirmed, and shows up to three cards; compare opens and closes;
// one is chosen and opens in the editor. A 4 bedroom home on 20 by 30 ft shows the cannot-fit
// card; a 4 bedroom home on 30 by 30 ft offers "Ask for 3 bedrooms instead of 4", which re-runs
// the layouts. axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation, and "AI" is
// only inside the exact honesty labels. One floor uses the wizard's default engine, so run with
// generator v2 on (opt-in, as BF-046 makes it the default):
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-simple-options --project=plan-simple-options-phone
// Screenshots go to the BF-050 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_OPTIONS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-050';
const LABELS = [
  "Understood by Tatva's rule-based reader (not Tatva AI)",
  'Suggested by Tatva AI. Check before applying',
  "From Tatva's rule table",
  "Explained by Tatva AI from Tatva's rule table",
  "Made by Tatva's layout rules (not Tatva AI)",
];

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

async function noAiWordOrScore(page: Page) {
  const text = await page.evaluate(() => document.body.innerText);
  let rest = text;
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
  expect(rest.match(/\bscore\b/gi) ?? []).toEqual([]);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const phone = (name: string) => name.endsWith('-phone');

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** Describes the home and answers the questions until the confirm card offers to make designs. */
async function describe(page: Page, sentence: string) {
  await page.getByRole('textbox', { name: 'Describe your home in your own words' }).fill(sentence);
  await page.getByRole('button', { name: 'Start my design' }).click();
  const log = page.getByRole('log', { name: 'Conversation with Tatva' });
  await expect(log).toContainText(sentence);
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
  const go = page.getByRole('button', { name: 'Looks right, make my designs' });
  await expect(go).toBeVisible();
  await go.click();
}

const plan = (page: Page) => page.locator('main[data-plan-area]');

/** The conversation log; on a phone the sheet is raised to read it and lowered again. */
async function expectLog(page: Page, onPhone: boolean, text: string | RegExp) {
  if (onPhone) await page.getByRole('button', { name: 'Show more', exact: true }).click();
  await expect(page.getByRole('log', { name: 'Conversation with Tatva' })).toContainText(text);
  if (onPhone) await page.getByRole('button', { name: 'Show less', exact: true }).click();
}

async function cardsIn(page: Page): Promise<Locator> {
  const list = plan(page).getByRole('list', { name: 'Designs' });
  await expect(list).toBeVisible({ timeout: 120_000 });
  return list.locator(':scope > li article');
}

test.describe('Option cards and compare (BF-050)', () => {
  test.beforeEach(async ({ page }, info) => {
    if (phone(info.project.name)) await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
  });

  test('3 bedrooms on 40 by 50 ft: cards, compare, choose', async ({ page }, info) => {
    test.setTimeout(180_000);
    const onPhone = phone(info.project.name);
    await describe(page, 'A 3 bedroom house on a 40 by 50 feet plot, east facing');
    const cards = await cardsIn(page);
    const n = await cards.count();
    expect(n).toBe(3);
    expect(n).toBeLessThanOrEqual(3);
    await expect(cards.first()).toBeFocused();
    await expect(cards.first().getByRole('heading', { level: 3 })).toHaveText('Design A');
    await expect(cards.first()).toContainText('3 bedrooms');
    await expect(cards.first()).toContainText(/Built-up area about [\d,]+ sq ft/);
    await expect(plan(page)).toContainText("Made by Tatva's layout rules (not Tatva AI)");
    await expectLog(
      page,
      onPhone,
      /Here (are|is) \d designs? for your 3BHK on a 40 by 50 ft plot\./,
    );
    await noAiWordOrScore(page);
    await serious(page, 'option cards');
    expect(await noSidewaysScroll(page)).toBe(true);
    const choose = plan(page).getByRole('button', { name: 'Choose design A' });
    expect((await choose.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await shot(page, onPhone ? 'cards-375.png' : 'cards-1440.png');
    if (onPhone && n > 1) {
      await expect(plan(page)).toContainText(`1 of ${n}`);
      await plan(page).getByRole('button', { name: 'Next', exact: true }).click();
      await expect(plan(page)).toContainText(`2 of ${n}`);
      await plan(page).getByRole('button', { name: 'Previous', exact: true }).click();
    }

    if (n >= 2) {
      await plan(page).getByRole('button', { name: 'Compare designs' }).click();
      const compare = plan(page).getByRole('region', { name: 'Compare designs' });
      await expect(compare).toBeVisible();
      await expect(compare.getByRole('heading', { name: 'What is different' })).toBeVisible();
      await noAiWordOrScore(page);
      await serious(page, 'compare');
      expect(await noSidewaysScroll(page)).toBe(true);
      await shot(page, onPhone ? 'compare-375.png' : 'compare-1440.png');
      await compare.getByRole('button', { name: 'Back to the designs' }).click();
      await expect(plan(page).getByRole('button', { name: 'Compare designs' })).toBeFocused();
    }

    await plan(page).getByRole('button', { name: 'Choose design A' }).click();
    await expect(page.getByRole('textbox', { name: 'Plan name' })).toBeVisible({ timeout: 30_000 });
    await noAiWordOrScore(page);
  });

  test('4 bedrooms on 20 by 30 ft: the cannot-fit card', async ({ page }, info) => {
    test.setTimeout(180_000);
    const onPhone = phone(info.project.name);
    await describe(page, 'A 4 bedroom house on a 20 by 30 feet plot, east facing');
    const heading = plan(page).getByRole('heading', {
      name: 'Your plot is too small for everything you asked for',
    });
    await expect(heading).toBeVisible({ timeout: 120_000 });
    await expect(heading).toBeFocused();
    await expect(plan(page)).toContainText(/These rooms need at least about [\d,]+ sq ft/);
    await expect(plan(page).getByRole('button', { name: 'Change my answers' })).toBeVisible();
    await noAiWordOrScore(page);
    await serious(page, 'cannot fit');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, onPhone ? 'cannot-fit-375.png' : 'cannot-fit-1440.png');
  });

  test('4 bedrooms on 30 by 30 ft: a relax button re-runs the layouts', async ({ page }, info) => {
    test.setTimeout(180_000);
    const onPhone = phone(info.project.name);
    await describe(page, 'A 4 bedroom house on a 30 by 30 feet plot, east facing');
    const relax = plan(page).getByRole('button', { name: 'Ask for 3 bedrooms instead of 4' });
    await expect(relax).toBeVisible({ timeout: 120_000 });
    await relax.click();
    // The new answer: cards, or a new cannot-fit card (never a silent loop).
    await expect(
      plan(page)
        .getByRole('list', { name: 'Designs' })
        .or(plan(page).getByRole('heading', { level: 2 }).first()),
    ).toBeVisible({ timeout: 120_000 });
    await expect(plan(page).getByRole('button', { name: 'Undo my last change' })).toBeVisible();
    await expectLog(page, onPhone, 'You chose: 3 bedrooms instead of 4');
    await noAiWordOrScore(page);
    await serious(page, 'after relax');
    await shot(page, onPhone ? 'relaxed-375.png' : 'relaxed-1440.png');
  });
});

// BF-051 walk: "show me another design" on the option cards screen (typed on a laptop, the chips
// in the bottom sheet on a phone), then "keep the pooja room and show me others" (no design is
// chosen yet, so Tatva says so and still shows new designs), then the Simple editor's "Show me
// other designs" with the current design first; choosing one is one undoable step. Locks have no
// button yet (BF-073), so the lock walk is covered by the unit tests. Run only these with
// --grep "BF-051"; screenshots go to the BF-051 record folder.
const SHOTS_51 =
  process.env.PLAN_REGEN_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-051';

async function shot51(page: Page, name: string) {
  mkdirSync(SHOTS_51, { recursive: true });
  await page.screenshot({ path: join(SHOTS_51, name) });
}

test.describe('Regenerate with locks and preferences (BF-051)', () => {
  test.beforeEach(async ({ page }, info) => {
    if (phone(info.project.name)) await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
  });

  test('BF-051: show me another design', async ({ page }, info) => {
    test.setTimeout(240_000);
    const onPhone = phone(info.project.name);
    await describe(page, 'A 3 bedroom house on a 40 by 50 feet plot, east facing');
    const cards = await cardsIn(page);
    const before = await cards.first().locator('img, svg').first().innerHTML();
    if (onPhone) {
      await page.getByRole('button', { name: 'Show more', exact: true }).click();
      const chip = page.getByRole('button', { name: 'More affordable', exact: true });
      await expect(chip).toHaveAttribute('aria-pressed', 'false');
      expect((await chip.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await chip.click();
      await expect(chip).toHaveAttribute('aria-pressed', 'true');
      expect(await noSidewaysScroll(page)).toBe(true);
      await serious(page, 'regenerate chips (phone)');
      await shot51(page, 'chips-375.png');
      await chip.click();
      await page.getByRole('button', { name: 'Show me other designs' }).click();
      // The sheet lowers by itself when the new designs arrive (no "Show less" race).
      await expect(page.locator('section[data-layout="sheet"]')).toHaveAttribute(
        'data-sheet',
        'peek',
        { timeout: 120_000 },
      );
    } else {
      await expect(page.getByRole('button', { name: 'Follow Vastu', exact: true })).toBeVisible();
      const box = page.getByRole('textbox', { name: 'Tell Tatva what you would like' });
      await box.fill('show me another design');
      await box.press('Enter');
      await expect(page.getByRole('log', { name: 'Conversation with Tatva' })).toContainText(
        'New designs',
      );
      await expect(page.getByRole('log', { name: 'Conversation with Tatva' })).toContainText(
        "Understood by Tatva's rule-based reader (not Tatva AI)",
      );
    }
    const again = await cardsIn(page);
    await expect(again.first()).toBeVisible({ timeout: 120_000 });
    await expect
      .poll(async () => again.first().locator('img, svg').first().innerHTML(), { timeout: 120_000 })
      .not.toBe(before);
    await noAiWordOrScore(page);
    await serious(page, 'new designs');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot51(page, onPhone ? 'another-375.png' : 'another-1440.png');
  });

  test('BF-051: keep the pooja room, then other designs under the plan', async ({ page }, info) => {
    test.setTimeout(300_000);
    const onPhone = phone(info.project.name);
    await describe(
      page,
      'A 3 bedroom house with a pooja room on a 40 by 50 feet plot, east facing',
    );
    await cardsIn(page);
    if (!onPhone) {
      const box = page.getByRole('textbox', { name: 'Tell Tatva what you would like' });
      await box.fill('keep the pooja room and show me others');
      await box.press('Enter');
      await expect(page.getByRole('log', { name: 'Conversation with Tatva' })).toContainText(
        'Choose a design first. Then Tatva can keep its rooms.',
      );
      await cardsIn(page);
    }
    await plan(page).getByRole('button', { name: 'Choose design A' }).click();
    // BF-060: on a phone the plan's lower edge is under the conversation sheet, so "Show me other
    // designs" is in the sheet, as on the option cards screen: raise it first.
    if (onPhone) {
      await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Show more', exact: true }).click();
    }
    const other = page.getByRole('button', { name: 'Show me other designs' });
    await expect(other).toBeVisible({ timeout: 30_000 });
    await other.scrollIntoViewIfNeeded();
    await other.click();
    const current = page.locator('article[data-current]');
    await expect(current).toBeVisible({ timeout: 120_000 });
    await expect(current).toContainText('Your current design');
    await expect(page.locator('ul:has(article[data-current])')).toContainText('What changed');
    await expect(
      page.getByRole('heading', { level: 2 }).filter({ hasText: 'new design' }),
    ).toContainText('Your current design is first, so you can compare.');
    await noAiWordOrScore(page);
    await serious(page, 'regenerate under the plan');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot51(page, onPhone ? 'under-plan-375.png' : 'under-plan-1440.png');
    await page.getByRole('button', { name: 'Choose new design A' }).click();
    await expect(
      page.getByText('You chose a new design. Your previous design is saved as a version.'),
    ).toBeVisible();
    await expect(current).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo', exact: true }).first()).toBeEnabled();
    await shot51(page, onPhone ? 'chosen-375.png' : 'chosen-1440.png');
  });
});
