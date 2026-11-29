import { expect, type Page, test } from '@playwright/test';
import { HONESTY_LABELS } from '../src/components/plan-studio/honesty';
import {
  aiWordsOutsideLabels,
  answerQuestions,
  ask,
  assertNoAiWord,
  chooseOption,
  log,
  needsBeginner,
  openChecks,
  openHome,
  optionCards,
  pageTexts,
  requestChange,
  watchModelCalls,
} from './plan-beginner-helpers';

// BF-170 (D-BF-1700): the "no AI word" check. Part one is its unit test on a fake page (no server
// needed): each exact `HONESTY_LABELS` entry passes; "AI suggestion", an `aria-label="AI"`, a title,
// an alt, a placeholder and a label one character away from an entry ("(no AI)") all fail. Part two
// walks the rule path (home, understanding, a question, confirm, options, workspace, a change
// preview, the checks and "Why?") and checks the label text itself: the rule-based labels show
// exactly, and the model labels never show on the rule path. The other journeys run the check at
// every step too.

test.describe('The "no AI word" check on a fake page (BF-170)', () => {
  const fails = async (page: Page, html: string) => {
    await page.setContent(`<main>${html}</main>`);
    return aiWordsOutsideLabels(await pageTexts(page));
  };

  test('passes with each exact honesty label', async ({ page }) => {
    for (const label of Object.values(HONESTY_LABELS)) {
      expect(await fails(page, `<p>${label}</p>`), label).toEqual([]);
      expect(await fails(page, `<button aria-label="${label}">x</button>`), label).toEqual([]);
    }
    expect(await fails(page, `<p>Kitchen, 3.0 by 2.7 metres. Said by you.</p>`)).toEqual([]);
    // Words that only contain the letters are not the word.
    expect(await fails(page, '<p>Main bedroom, said, aisle, Thai, plain</p>')).toEqual([]);
    // The site's Help link to the Tatva AI explainer page, exactly.
    expect(await fails(page, '<nav><a href="/help">How Tatva AI works</a></nav>')).toEqual([]);
  });

  test('fails on "AI" anywhere else, in any case, and on a near match', async ({ page }) => {
    const bad = [
      '<p>AI suggestion</p>',
      '<p>ai estimate</p>',
      '<button aria-label="AI">Go</button>',
      '<span title="Made with AI">i</span>',
      '<img alt="AI picture" src="data:,">',
      '<input placeholder="Ask the AI">',
      "<p>Made by Tatva's layout rules (no AI)</p>",
      "<p>Made by Tatva's layout rules (not Tatva AI).</p><p>Also AI here</p>",
      "<p>made by tatva's layout rules (not ai)</p>",
      "<p>Understood by Tatva's rule based reader (not AI)</p>",
      // Only the exact Help link text is allowed, never other Tatva AI wording on a plan page.
      '<p>Tatva AI drew this plan</p>',
    ];
    for (const html of bad) expect((await fails(page, html)).length, html).toBeGreaterThan(0);
  });

  test('keeps no list of its own: the labels are the product constant', () => {
    expect(Object.values(HONESTY_LABELS)).toContain("Made by Tatva's layout rules (not Tatva AI)");
    expect(Object.values(HONESTY_LABELS)).toHaveLength(5);
  });
});

test.describe('Honesty labels on the rule path (BF-170)', () => {
  needsBeginner();

  test('every state says "AI" only inside an exact label; model labels never show', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const model = watchModelCalls(page);
    const states: string[] = [];
    const check = async (state: string) => {
      await assertNoAiWord(page, state);
      const all = (await pageTexts(page)).join('\n');
      expect(all, `${state}: no model label on the rule path`).not.toContain(HONESTY_LABELS.model);
      expect(all, `${state}: no model label on the rule path`).not.toContain(
        HONESTY_LABELS.modelExplained,
      );
      states.push(state);
    };

    await openHome(page);
    await check('home');
    await ask(page, '3BHK with a pooja room on a 40 by 50 feet plot, one floor, east facing');
    // Every Tatva reply in the conversation carries the rule-based reader's exact label.
    await expect(log(page)).toContainText(HONESTY_LABELS.ruleReader);
    await check('understood and first question');
    await answerQuestions(page, ['No, design based on my other preferences']);
    await check('ready');
    await page.getByRole('button', { name: 'Make my designs', exact: true }).click();
    await check('confirm');
    await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
    await optionCards(page);
    await expect(page.getByText(HONESTY_LABELS.layout).first()).toBeVisible();
    await check('options');
    await chooseOption(page, 1);
    await check('workspace');
    await requestChange(page, 'make the kitchen deeper');
    await check('change preview');
    const list = await openChecks(page);
    await check('checks');
    const card = list.getByTestId('finding-card').first();
    await card.getByRole('button', { name: /^Why\?/ }).click();
    await expect(card.getByRole('region')).toContainText(HONESTY_LABELS.ruleTable);
    await check('why');
    test.info().annotations.push({ type: 'states checked', description: states.join(' | ') });
    expect(model, 'no request to a model route').toEqual([]);
  });
});
