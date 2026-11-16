import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-194 walk in a real browser at 1280 by 800 (project plan-vastu-edit) and 375 by 812 (project
// plan-vastu-edit-phone): a one-floor 3 bedroom home, east facing, with "Consider Vastu where
// practical" and north taken from the front; design A is chosen. Then, in words:
// 1. "is my home 100% Vastu?" gets the honest answer (never a yes);
// 2. "check the kitchen placement" explains from Tatva's rule table and changes nothing;
// 3. the master bedroom is swapped out of its corner, then the "Make it more Vastu friendly" chip
//    previews a change: "What changes", Vastu before and after, the changed
//    preference, "Show the other choice" when there is one; Apply is one step (the undo toast).
// axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation on the answers and the
// preview; on a phone the preview sits in the bottom sheet, its buttons stack, nothing scrolls
// sideways. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-vastu-edit*'
// Screenshots go to the BF-194 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_VASTU_EDIT_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-194';
const VASTU_Q =
  'Would you like us to consider traditional Indian Vastu principles while designing your home?';
const BANNED = /\b(?:100%|compliant|guaranteed|dosh|bad luck|violation|must)\b/i;

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.body, {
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

const conversation = (page: Page) => page.locator('section[data-layout]');
const preview = (page: Page) => page.getByTestId('edit-preview');
const tatvaReplies = (page: Page) =>
  conversation(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });

async function say(page: Page, words: string) {
  await expect(conversation(page).getByTestId('composer-hold')).toHaveCount(0);
  const before = await tatvaReplies(page).count();
  await conversation(page).getByRole('textbox').fill(words);
  await conversation(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(tatvaReplies(page)).toHaveCount(before + 1, { timeout: 20_000 });
  return tatvaReplies(page).last();
}

/** Opens the phone sheet to its full height, so the conversation's replies show. */
async function openSheet(page: Page, phone: boolean) {
  if (!phone) return;
  const more = page.getByRole('button', { name: /Show more/ });
  for (let i = 0; i < 2 && (await more.count()) && (await more.first().isVisible()); i++)
    await more.first().click();
}

async function chooseDesign(page: Page) {
  await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
  await page.evaluate(() => window.localStorage.clear());
  await page.reload({ waitUntil: 'load' });
  await page
    .getByRole('textbox', { name: 'Describe your home in your own words' })
    .fill('A 3 bedroom house on a 40 by 50 feet plot, one floor, east facing, no parking');
  await page.getByRole('button', { name: 'Start my design' }).click();
  const group = page.getByRole('group', { name: VASTU_Q });
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: 'Consider Vastu where practical' }).click();
  const north = page.getByRole('group', { name: 'Do you know where north is?' });
  await expect(north).toBeVisible();
  await north.getByRole('button', { name: 'Use my front direction' }).click();
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  for (let i = 0; i < 8 && !(await make.isVisible()); i++) {
    const b = page.getByRole('button', { name: 'One floor', exact: true });
    if ((await b.count()) && (await b.first().isVisible())) await b.first().click();
    else await page.waitForTimeout(300);
  }
  await make.click();
  await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
  const choose = page.getByRole('button', { name: 'Choose design A' });
  await expect(choose).toBeVisible({ timeout: 120_000 });
  await choose.click();
  await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
}

test.describe('Vastu edits by words (BF-194)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('certainty, check, the chip, the preview, the other choice and Apply', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const phone = info.project.name.endsWith('-phone');
    const tag = phone ? '375' : '1280';
    await chooseDesign(page);
    await openSheet(page, phone);

    // 1. Certainty: the honest answer, never a yes. BF-195 (D-BF-1955): a percentage is the
    // guarantee refusal, which still runs the check.
    const sure = await say(page, 'is my home 100% Vastu?');
    await expect(sure).toContainText(
      'Tatva never certifies a home as fully Vastu. Vastu is a tradition, not a rule that can be certified.',
    );
    await expect(sure).toContainText(/\d+ of \d+ preferences checked match\./);
    await expect(sure).not.toContainText(/\byes\b/i);
    const fully = await say(page, 'is my home fully Vastu?');
    await expect(fully).toContainText(
      'Tatva does not certify Vastu. Here is how this design matches the preferences you chose.',
    );

    // 2. A check explains from the rule table; no preview.
    const check = await say(page, 'check the kitchen placement');
    await expect(check).toContainText("From Tatva's rule table");
    await expect(check).toContainText('Kitchen:');
    await expect(preview(page)).toHaveCount(0);
    await serious(page, `answers ${tag}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, `vastu-check-${tag}.png`);

    // 3. Move a matching room away first (so a Vastu change surely exists), then the chip.
    for (const s of [
      'swap the master bedroom and bedroom 2',
      'swap the master bedroom and bedroom 3',
      'swap the master bedroom and the living room',
    ]) {
      await say(page, s);
      const apply = preview(page).getByRole('button', { name: 'Apply', exact: true });
      if ((await preview(page).count()) && (await apply.isEnabled())) {
        await apply.click();
        await expect(preview(page)).toHaveCount(0);
        break;
      }
      if (await preview(page).count())
        await preview(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    }
    await expect(conversation(page).getByTestId('composer-hold')).toHaveCount(0, {
      timeout: 15_000,
    });
    const chip = conversation(page).getByRole('button', {
      name: 'Make it more Vastu friendly',
      exact: true,
    });
    await expect(chip).toBeVisible();
    const before = await tatvaReplies(page).count();
    await chip.click();
    await expect(tatvaReplies(page)).toHaveCount(before + 1, { timeout: 20_000 });
    const card = preview(page);
    await expect(card).toBeVisible();
    await expect(card.getByText('What changes', { exact: true })).toBeVisible();
    await expect(card.getByTestId('preview-vastu-line')).toHaveText(/^Vastu: .+\.$/);
    await expect(card).toContainText(/(Kitchen|Pooja room|Master bedroom): Matches, was /);
    await expect(card).toContainText('Understood by Tatva');
    expect(await card.innerText()).not.toMatch(BANNED);
    const apply = card.getByRole('button', { name: 'Apply', exact: true });
    const cancel = card.getByRole('button', { name: 'Cancel', exact: true });
    await expect(apply).toBeEnabled();
    if (phone) {
      // Buttons stack on a phone: Apply above Cancel or beside it in a wrapped row.
      const a = (await apply.boundingBox())!;
      const c = (await cancel.boundingBox())!;
      expect(a.width).toBeGreaterThan(0);
      expect(a.x + a.width <= 375 && c.x + c.width <= 375).toBe(true);
    }
    await card.scrollIntoViewIfNeeded();
    await serious(page, `preview ${tag}`);
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, `vastu-preview-${tag}.png`);
    const other = card.getByRole('button', { name: 'Show the other choice', exact: true });
    if (await other.count()) {
      const first = await card.getByTestId('preview-summary').innerText();
      await other.click();
      await expect(card).toContainText(/Choice 2 of [23]/);
      expect(await card.getByTestId('preview-summary').innerText()).not.toBe(first);
      await shot(page, `vastu-other-choice-${tag}.png`);
    }
    // Keyboard path: Apply is reached and pressed with the keyboard.
    await apply.focus();
    await page.keyboard.press('Enter');
    await expect(preview(page)).toHaveCount(0);
    await expect(tatvaReplies(page).last()).toContainText('Done. Undo at the top takes it back.');
    await shot(page, `vastu-applied-${tag}.png`);
  });
});
