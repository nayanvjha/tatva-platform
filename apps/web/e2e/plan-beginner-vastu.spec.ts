import { expect, type Page, test } from '@playwright/test';
import {
  answerQuestions,
  ask,
  chooseOption,
  makeDesigns,
  needsBeginner,
  openChecks,
  openHome,
  optionCards,
  step,
  watchModelCalls,
} from './plan-beginner-helpers';

// BF-170: Vastu (BF-192 and BF-193 merged). Asked for Vastu with the front direction given, the
// checks show the Vastu section with its cards (north taken from the front, said so). With neither
// the front nor north known, the section says "Not evaluated" and why: Tatva never guesses.
const SENTENCE = '3BHK on a 40 by 50 feet plot, one floor, as per vastu';

async function vastuSection(page: Page, answers: readonly string[]) {
  await openHome(page);
  await ask(page, SENTENCE);
  const asked = await answerQuestions(page, answers);
  expect(asked.length).toBeLessThanOrEqual(4);
  await makeDesigns(page);
  await optionCards(page);
  await chooseOption(page, 1);
  const list = await openChecks(page);
  const section = list.getByTestId('vastu-section');
  await expect(section).toBeVisible();
  await expect(section.getByRole('heading', { name: 'Vastu preferences' })).toBeVisible();
  await expect(
    section.getByText('Vastu is a tradition, not a building rule. This is not a certificate.'),
  ).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  return section;
}

test.describe('Vastu (BF-170)', () => {
  needsBeginner();

  test('front direction given: the Vastu card', async ({ page }, info) => {
    test.setTimeout(240_000);
    const model = watchModelCalls(page);
    const section = await vastuSection(page, ['East', 'Use my front direction']);
    await expect(
      section.getByText(
        'We have taken north from your front direction. Set north on the compass for a more exact check.',
      ),
    ).toBeVisible();
    const card = section.getByTestId('vastu-card').first();
    await expect(card).toBeVisible();
    await expect(card).toContainText('What was checked');
    await expect(card).toContainText('Source:');
    expect(await section.innerText()).not.toMatch(/\b(?:100%|guaranteed|dosh|bad luck)\b/i);
    await step(page, info, '01-vastu-card');
    expect(model, 'no request to a model route').toEqual([]);
  });

  test('north and front unknown: "Not evaluated"', async ({ page }, info) => {
    test.setTimeout(240_000);
    const model = watchModelCalls(page);
    const section = await vastuSection(page, ["I'm not sure"]);
    await expect(page.getByTestId('vastu-label')).toHaveText('Not evaluated');
    await expect(
      section
        .getByText(
          'Not evaluated: Tatva does not know which way your plot faces or where north is. Tatva never guesses.',
        )
        .first(),
    ).toBeVisible();
    await expect(section.getByRole('button', { name: 'Set north on the compass' })).toBeVisible();
    await step(page, info, '02-not-evaluated');
    expect(model, 'no request to a model route').toEqual([]);
  });
});
