import { expect, type Page, type TestInfo, test } from '@playwright/test';
import {
  answerQuestions,
  apply,
  ask,
  canApply,
  cancelPreview,
  chooseOption,
  makeDesigns,
  needsBeginner,
  openHome,
  optionCards,
  preview,
  requestChange,
  roomNames,
  step,
  undoButton,
  watchModelCalls,
} from './plan-beginner-helpers';

// BF-170: three changes in words, "make the kitchen bigger", "add a study" and "move the pooja room
// to the north-east", on a one-floor 3BHK with a pooja room. Each shows a preview (its summary and
// its checks, with the rule-based reader's label), Apply changes the plan and Undo restores it
// exactly (every room's name, size and area, read from the plan's accessible names). One
// impossible change gets a plain refusal and changes nothing. A generated design differs by size,
// so each change tries the prompt's sentence first and then fixed fallbacks (BF-072's approach);
// the sentence used is written to the test's annotations and the record.
const SENTENCE = '3BHK with a pooja room on a 40 by 50 feet plot, one floor, east facing';
const READER = "Understood by Tatva's rule-based reader (not Tatva AI)";

const CHANGES = {
  bigger: [
    'make the kitchen bigger',
    'make the kitchen deeper',
    'make the living room bigger',
    'make the dining deeper',
  ],
  add: [
    'add a study',
    'add a study next to the living room',
    'add a store room next to the kitchen',
  ],
  move: [
    'move the pooja room to the north-east',
    'move the pooja room to the east',
    'move bedroom 2 next to the living room',
    'move the dining towards the back',
  ],
} as const;

/** Answers a "where should it go" question with its first "Next to ..." choice. */
async function answerWhere(page: Page) {
  const where = page
    .locator('section[data-layout] li')
    .filter({ hasText: /^Tatva/ })
    .last()
    .getByRole('button', { name: /^Next to / });
  if (await where.count()) {
    await where.first().click();
    await expect(preview(page).or(page.getByText(/no space/i).last())).toBeVisible();
  }
}

/** Tries each sentence until a preview's Apply is on; applies, checks, undoes. */
async function changeApplyUndo(
  page: Page,
  info: TestInfo,
  kind: keyof typeof CHANGES,
): Promise<string> {
  for (const sentence of CHANGES[kind]) {
    const before = await roomNames(page);
    const reply = await requestChange(page, sentence);
    if (!(await preview(page).isVisible())) await answerWhere(page);
    if (!(await canApply(page))) {
      info.annotations.push({
        type: `${kind}: not applied`,
        description: `"${sentence}": ${reply.replace(/\s+/g, ' ').slice(0, 160)}`,
      });
      if (await preview(page).isVisible()) await cancelPreview(page);
      continue;
    }
    // The preview: what changes in words, its checks, and the reader's honest label.
    await expect(preview(page).getByTestId('preview-summary')).not.toBeEmpty();
    await expect(preview(page)).toContainText('Checks');
    await expect(page.locator('section[data-layout]')).toContainText(READER);
    await step(page, info, `${kind}-preview`);
    await apply(page);
    await expect.poll(() => roomNames(page)).not.toEqual(before);
    await step(page, info, `${kind}-applied`);
    await undoButton(page).click();
    await expect.poll(() => roomNames(page)).toEqual(before);
    info.annotations.push({ type: `${kind}: sentence used`, description: sentence });
    return sentence;
  }
  throw new Error(`${kind}: no sentence gave a change the engine could apply`);
}

test.describe('Changes in words (BF-170)', () => {
  needsBeginner();

  test('bigger, add and move: preview, apply, undo; an impossible change is refused', async ({
    page,
  }, info) => {
    test.setTimeout(300_000);
    const model = watchModelCalls(page);
    await openHome(page);
    await ask(page, SENTENCE);
    await answerQuestions(page, ['No, design based on my other preferences']);
    await makeDesigns(page);
    await optionCards(page);
    await chooseOption(page, 1);
    await step(page, info, '01-workspace');

    const used = [
      await changeApplyUndo(page, info, 'bigger'),
      await changeApplyUndo(page, info, 'add'),
      await changeApplyUndo(page, info, 'move'),
    ];
    expect(used).toHaveLength(3);

    // An impossible change: a plain refusal in words, no preview to apply, nothing changed.
    const before = await roomNames(page);
    const reply = await requestChange(page, 'make the living room 100 feet wider');
    info.annotations.push({ type: 'impossible: reply', description: reply.replace(/\s+/g, ' ') });
    expect(await canApply(page)).toBe(false);
    expect(reply).not.toMatch(/\b(?:error|exception|undefined|null|NaN)\b/i);
    expect(reply).not.toContain('Done.');
    // BF-198 (D-BF-1982): the true reason (it does not fit the plot), not a wall that broke.
    expect(reply).toMatch(/does not fit/);
    expect(reply).not.toMatch(/closed by walls/);
    expect(await roomNames(page)).toEqual(before);
    await step(page, info, '02-refused');
    if (await preview(page).isVisible()) await cancelPreview(page);
    expect(await roomNames(page)).toEqual(before);

    expect(model, 'no request to a model route').toEqual([]);
  });
});
