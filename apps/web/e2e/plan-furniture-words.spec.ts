import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-091 walk in a real browser at 1440 and 375 px (projects plan-furniture-words and
// plan-furniture-words-phone): a one-floor 3 bedroom home on a 40 by 50 ft plot is described and
// design A is chosen; then furniture is asked for in words in the workspace conversation:
// "add a king-size bed" (Tatva asks which room; a chip answers), the preview with "Generic, not a
// real product", Apply with the toast "Added King-size bed.", and the toast's Undo; "furnish the
// kitchen" lists its pieces; a piece that cannot fit is held with the engine's reason and Apply
// off. axe-core on the preview (serious and critical fail) and the no-"AI"-word check (only the
// exact HONESTY_LABELS may hold it). PLAN_STUDIO_E2E=on turns PLAN_STUDIO_FURNITURE on in the test
// server. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-furniture-words*'
// Screenshots go to the BF-091 record folder.
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_FURNITURE_WORDS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-091';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const LABEL = "Understood by Tatva's rule-based reader (not Tatva AI)";
const LABELS = [
  LABEL,
  'Suggested by Tatva AI. Check before applying',
  "From Tatva's rule table",
  "Explained by Tatva AI from Tatva's rule table",
  "Made by Tatva's layout rules (not Tatva AI)",
];

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, selector: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async (sel) => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.querySelector(sel)!, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
  }, selector);
  const bad = result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`);
  expect(bad).toEqual([]);
}

/** The conversation's text says "AI" only inside the exact labels (BF-170's check). */
async function assertNoAiWord(region: Locator) {
  let rest = await region.innerText();
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
}

async function chooseDesign(page: Page) {
  await page
    .getByRole('textbox', { name: 'Describe your home in your own words' })
    .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing, no vastu');
  await page.getByRole('button', { name: 'Start my design' }).click();
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const answers = ['One floor', 'East', 'No parking after all'];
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

const conversation = (page: Page) => page.locator('section[data-layout]');
const preview = (page: Page) => page.getByTestId('edit-preview');
const tatvaReplies = (page: Page) =>
  conversation(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });

/** On a phone the sheet peeks; "Show more" raises it so the messages and chips show. */
async function showMore(page: Page) {
  const more = conversation(page).getByRole('button', { name: 'Show more', exact: true });
  if ((await conversation(page).getAttribute('data-sheet')) === 'peek' && (await more.isVisible()))
    await more.click();
}

async function say(page: Page, words: string) {
  const before = await tatvaReplies(page).count();
  const box = conversation(page).getByRole('textbox');
  await box.fill(words);
  await box.press('Enter');
  await expect(tatvaReplies(page)).toHaveCount(before + 1);
  await showMore(page);
}

test.describe('Furniture by words (BF-091)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('add a king-size bed, Apply, Undo; furnish the kitchen; a piece that cannot fit', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const tag = info.project.name.endsWith('-phone') ? '375' : '1440';
    mkdirSync(SHOTS, { recursive: true });
    const shot = (name: string) => page.screenshot({ path: join(SHOTS, `${tag}-${name}.png`) });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);

    // 1. "add a king-size bed": Tatva asks which room; each bedroom chip is tried until the
    // engine finds a free wall.
    let applied = false;
    for (let i = 0; i < 3 && !applied; i++) {
      await say(page, 'add a king-size bed');
      const ask = tatvaReplies(page).last();
      await expect(ask).toContainText('Which room should the King-size bed go in?');
      const chips = ask.getByRole('button');
      if ((await chips.count()) <= i) break;
      const before = await tatvaReplies(page).count();
      await chips.nth(i).click();
      await expect(tatvaReplies(page)).toHaveCount(before + 1);
      await expect(preview(page)).toBeVisible();
      const apply = preview(page).getByRole('button', { name: 'Apply', exact: true });
      if (!(await apply.isEnabled())) {
        await preview(page).getByRole('button', { name: 'Cancel', exact: true }).click();
        continue;
      }
      await expect(preview(page).getByTestId('preview-summary')).toHaveText(
        /^Add King-size bed to /,
      );
      await expect(preview(page).getByTestId('preview-pieces')).toContainText(
        /King-size bed, .+ x .+, against the \w+ wall/,
      );
      await expect(preview(page)).toContainText('Generic, not a real product');
      await expect(preview(page)).toContainText(LABEL);
      await assertNoAiWord(conversation(page));
      await serious(page, '[data-testid="edit-preview"]');
      await shot('1-preview');
      await apply.click();
      await expect(preview(page)).toHaveCount(0);
      const toast = page.getByTestId('undo-toast');
      await expect(toast).toContainText('Added King-size bed.');
      await shot('2-applied');
      await toast.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(toast).toHaveCount(0);
      applied = true;
    }
    expect(applied).toBe(true);

    // 2. "furnish the kitchen": one line per piece (or what could not fit), then Cancel.
    await say(page, 'furnish the kitchen');
    await expect(preview(page)).toBeVisible();
    await expect(preview(page).getByTestId('preview-summary')).toHaveText(/^Furnish /);
    await expect(preview(page).getByTestId('preview-pieces')).toBeVisible();
    await assertNoAiWord(conversation(page));
    await shot('3-furnish');
    await preview(page).getByRole('button', { name: 'Cancel', exact: true }).click();

    // 3. A piece that cannot fit: held, with the engine's reason, Apply off.
    await say(page, 'add 4 king-size beds to the kitchen');
    await expect(preview(page)).toBeVisible();
    await expect(preview(page).getByTestId('preview-blocked')).toContainText(
      /does not fit|leave no wall long enough/,
    );
    await expect(preview(page).getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
    await assertNoAiWord(conversation(page));
    await serious(page, '[data-testid="edit-preview"]');
    await shot('4-no-space');
  });
});
