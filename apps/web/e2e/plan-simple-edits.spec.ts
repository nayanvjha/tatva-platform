import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-072 walk in a real browser (project plan-simple-edits, 1440 by 900): a one-floor 3 bedroom
// home on a 40 by 50 ft plot is described and design A is chosen; then three changes are typed
// in the workspace conversation: a room made bigger (Tatva asks "By how much?" and a chip
// answers), a room added and a room moved. Each shows a preview with the honest label, is
// applied (one undo step) and undone with the top bar's Undo. A generated design differs by
// size and layout, so each change tries a short list of sentences until the engine offers one
// it can apply. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-simple-edits
// Screenshots go to the BF-072 record folder.
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_EDITS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-072';
const LABEL = "Understood by Tatva's rule-based reader (not Tatva AI)";
const LABELS = [
  LABEL,
  'Suggested by Tatva AI. Check before applying',
  "From Tatva's rule table",
  "Explained by Tatva AI from Tatva's rule table",
  "Made by Tatva's layout rules (not Tatva AI)",
];

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** The conversation's text says "AI" only inside the exact labels. */
async function noAiWord(region: Locator) {
  let rest = await region.innerText();
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
}

/** Describes the home, answers the questions and chooses design A (the BF-050 walk). */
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
const top = (page: Page) => page.getByTestId('simple-top-bar');
const tatvaReplies = (page: Page) =>
  conversation(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });

async function say(page: Page, words: string) {
  const box = conversation(page).getByRole('textbox');
  await box.fill(words);
  await box.press('Enter');
}

/**
 * Tries each sentence until one gives a preview whose Apply is on; applies it, checks the reply
 * and the label, then Undo. `chip` answers a "By how much?" question when one comes.
 */
async function changeApplyUndo(page: Page, tag: string, sentences: string[], chip?: string) {
  const preview = page.getByTestId('edit-preview');
  for (const s of sentences) {
    const before = await tatvaReplies(page).count();
    await say(page, s);
    await expect(tatvaReplies(page)).toHaveCount(before + 1);
    const reply = tatvaReplies(page).last();
    if (chip && (await reply.innerText()).includes('By how much?')) {
      await shot(page, `${tag}-question.png`);
      await reply.getByRole('button', { name: chip, exact: true }).click();
      await expect(tatvaReplies(page)).toHaveCount(before + 2);
    }
    if (!(await preview.isVisible())) continue;
    const apply = preview.getByRole('button', { name: 'Apply', exact: true });
    if (!(await apply.isEnabled())) {
      await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
      continue;
    }
    await expect(preview).toContainText(LABEL);
    await noAiWord(conversation(page));
    await shot(page, `${tag}-preview.png`);
    const undo = top(page).getByRole('button', { name: 'Undo', exact: true });
    const redo = top(page).getByRole('button', { name: 'Redo', exact: true });
    await apply.click();
    await expect(preview).toHaveCount(0);
    await expect(tatvaReplies(page).last()).toContainText('Done. Undo at the top takes it back.');
    await expect(undo).toBeEnabled();
    await shot(page, `${tag}-applied.png`);
    await undo.click();
    await expect(redo).toBeEnabled();
    return s;
  }
  throw new Error(`${tag}: no sentence gave a change the engine could apply`);
}

test.describe('Edits in words in the simple workspace (BF-072)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('bigger, add and move: each previewed, applied and undone', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    await expect(conversation(page)).toHaveAttribute('data-layout', 'panel');

    const bigger = await changeApplyUndo(
      page,
      'bigger',
      [
        'make the kitchen deeper',
        'make the living room bigger',
        'make the dining deeper',
        'make bedroom 2 deeper',
        'make the kitchen bigger',
      ],
      '1 ft',
    );
    const added = await changeApplyUndo(page, 'add', [
      'add a store room next to the kitchen',
      'add a study next to the living room',
      'add a pooja room next to the living room',
      'add a store room in the south west corner',
      'add a study next to the dining',
    ]);
    const moved = await changeApplyUndo(page, 'move', [
      'move bedroom 2 next to the living room',
      'move bedroom 3 towards the front',
      'move the dining towards the back',
      'move bedroom 2 towards the left',
      'move the kitchen to the north west',
      'move bedroom 2 to the north east',
    ]);
    test
      .info()
      .annotations.push({ type: 'sentences', description: [bigger, added, moved].join(' | ') });

    // A refusal and a sentence Tatva cannot read yet, in plain words.
    await say(page, 'what size beam do I need');
    await expect(tatvaReplies(page).last()).toContainText('A structural engineer decides');
    // Focus comes back to the input after a reply (a question moves it to its first chip).
    await expect(conversation(page).getByRole('textbox')).toBeFocused();
    await say(page, 'blue sky');
    await expect(tatvaReplies(page).last()).toContainText('I could not understand that yet');
    await expect(
      conversation(page).getByRole('button', { name: 'Use Advanced editing' }),
    ).toBeVisible();
    await noAiWord(conversation(page));
    await shot(page, 'refusal-and-not-understood.png');
  });
});
