import { expect, type Page, test } from '@playwright/test';
import {
  answerQuestions,
  ask,
  chooseOption,
  makeDesigns,
  needsBeginner,
  openHome,
  optionCards,
  reopenFromHome,
  step,
} from './plan-beginner-helpers';

// BF-170: Simple to Advanced editing and back (BF-011, BF-062); the choice is remembered after a
// reload. On a phone "Advanced editing" is in "Menu" and asks first ("Open").
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const compact = async (page: Page) =>
  (await page.getByTestId('simple-top-bar').getAttribute('data-compact')) === 'true';

async function openAdvanced(page: Page) {
  if (await compact(page)) {
    await page.getByTestId('simple-top-bar').getByRole('button', { name: 'Menu' }).click();
    await page
      .getByTestId('simple-menu')
      .getByRole('button', { name: 'Advanced editing', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'Advanced editing' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
  } else await btn(page, 'Advanced editing').click();
  await expect(btn(page, 'Back to simple view')).toBeVisible();
}

test.describe('Simple and Advanced (BF-170)', () => {
  needsBeginner();

  test('switch to Advanced and back; the choice survives a reload', async ({ page }, info) => {
    test.setTimeout(240_000);
    await openHome(page);
    await ask(page, '3BHK on a 40 by 50 feet plot, one floor, east facing');
    await answerQuestions(page, ['No, design based on my other preferences']);
    await makeDesigns(page);
    await optionCards(page);
    await chooseOption(page, 1);
    await step(page, info, '01-simple');

    await openAdvanced(page);
    await expect(page.getByTestId('simple-workspace')).toHaveCount(0);
    // BF-198 (BF-170-R4 fixed): the Advanced "View" and "Units" switches meet axe's 24 px target
    // size at every width, so axe runs on this step in every project.
    await step(page, info, '02-advanced');
    await page.reload({ waitUntil: 'load' });
    await reopenFromHome(page);
    await expect(btn(page, 'Back to simple view')).toBeVisible({ timeout: 30_000 });

    await btn(page, 'Back to simple view').click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible();
    await page.reload({ waitUntil: 'load' });
    await reopenFromHome(page);
    await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
    await expect(btn(page, 'Back to simple view')).toHaveCount(0);
    await step(page, info, '03-simple-again');
  });

  test('Advanced at 768 px: every switch meets the 24 px target size', async ({ page }, info) => {
    test.skip(info.project.name !== 'plan-beginner-tablet', 'tablet only');
    test.setTimeout(240_000);
    await openHome(page);
    await ask(page, '3BHK on a 40 by 50 feet plot, one floor, east facing');
    await answerQuestions(page, ['No, design based on my other preferences']);
    await makeDesigns(page);
    await optionCards(page);
    await chooseOption(page, 1);
    await openAdvanced(page);
    for (const name of ['View', 'Units']) {
      const buttons = page.getByRole('group', { name, exact: true }).getByRole('button');
      for (const box of await buttons.evaluateAll((els) =>
        els.map((e) => e.getBoundingClientRect()).map((r) => [r.width, r.height]),
      )) {
        expect(box[0], `${name} switch width`).toBeGreaterThanOrEqual(24);
        expect(box[1], `${name} switch height`).toBeGreaterThanOrEqual(24);
      }
    }
    await step(page, info, '04-advanced-axe');
  });
});
