import { expect, test } from '@playwright/test';
import {
  answerQuestions,
  ask,
  makeDesigns,
  needsBeginner,
  openHome,
  step,
  watchModelCalls,
} from './plan-beginner-helpers';

// BF-170: the impossible case of `15-TESTING-STRATEGY.md` section 2. "4BHK on a 20 by 30 plot, one
// floor" gets no options: a plain reason ("Your plot is too small ...", with the smallest area the
// rooms need) and the way to relax a requirement: "Change my answers", plus a one-step relax button
// when one would fit. The plot is asked with its unit (the reader never guesses one).
test.describe('Cannot fit (BF-170)', () => {
  needsBeginner();

  test('4BHK on 20 by 30 ft: no options, a plain reason, a relax suggestion', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const model = watchModelCalls(page);
    await openHome(page);
    await ask(page, '4BHK on a 20 by 30 plot, one floor');
    const asked = await answerQuestions(page, [
      '20 x 30 ft',
      'No, design based on my other preferences',
      'No parking after all',
    ]);
    expect(asked.length).toBeLessThanOrEqual(4);
    await makeDesigns(page);

    const plan = page.locator('main[data-plan-area]');
    const heading = plan.getByRole('heading', {
      name: 'Your plot is too small for everything you asked for',
    });
    await expect(heading).toBeVisible({ timeout: 120_000 });
    await expect(heading).toBeFocused();
    await expect(plan).toContainText(/These rooms need at least about [\d,]+ sq ft/);
    await expect(plan).toContainText('Tatva will not show you a design that breaks these limits.');
    // A suggestion to relax a requirement: "Change my answers" always; a one-step relax button
    // ("Ask for 3 bedrooms instead of 4") only when that change would fit (BF-050), which on 20 by
    // 30 ft it does not (the rooms need about 905 sq ft, the plot allows about 600).
    await expect(
      plan.getByRole('heading', { name: 'What would you like to change?' }),
    ).toBeVisible();
    await expect(plan.getByRole('button', { name: 'Change my answers' })).toBeVisible();
    const relax = await plan.getByRole('button', { name: /^Ask for / }).allInnerTexts();
    info.annotations.push({ type: 'relax buttons', description: relax.join(' | ') || 'none' });
    // No options at all.
    await expect(plan.getByRole('list', { name: 'Designs' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Choose design/ })).toHaveCount(0);
    await step(page, info, '01-cannot-fit');
    expect(model, 'no request to a model route').toEqual([]);
  });
});
