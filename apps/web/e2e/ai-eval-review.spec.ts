import { expect, test } from '@playwright/test';
import { EVAL_PROVIDERS, EVAL_RUN_ID, EVAL_SUMMARY_REVEALED, evalPair } from './eval-fixtures';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const BASE = `**/api/v1/admin/ai/eval-runs/${EVAL_RUN_ID}`;

// ARD 12 (prompt 12 G, I.7): the blind A/B review. The list is a server read from the stub API;
// pairs, ratings and the summary are browser calls answered here. Provider names must not be in
// the page until the summary is revealed.
test.describe('AI eval blind review (ARD 12)', () => {
  test('the list shows the fake run and opens its review', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.goto(`${ADMIN}/ai/eval`);
    await expect(page.getByRole('heading', { level: 1, name: 'AI eval' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Eval runs, newest first' });
    await expect(table.getByRole('row', { name: /room-image\/v1/ })).toBeVisible();
    await expect(table.getByText('Fake adapter (test only)')).toBeVisible();
    for (const p of EVAL_PROVIDERS) expect(await page.textContent('body')).not.toContain(p);
  });

  test('rates two pairs with the keyboard; providers appear only after reveal', async ({
    page,
    context,
  }) => {
    await signInStaff(context, 'ops');
    let rated = 0;
    const bodies: unknown[] = [];
    await page.route(`${BASE}/pairs/next`, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(rated < 2 ? evalPair(rated + 1) : { state: 'done', rated }),
      }),
    );
    await page.route(`${BASE}/ratings`, (route) => {
      bodies.push(route.request().postDataJSON());
      rated += 1;
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' });
    });
    await page.route(`${BASE}/summary`, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(EVAL_SUMMARY_REVEALED),
      }),
    );

    await page.goto(`${ADMIN}/ai/eval/${EVAL_RUN_ID}`);
    await expect(page.getByText('Pair 1 of 2')).toBeVisible();
    await expect(page.getByRole('img', { name: 'Left picture' })).toBeVisible();
    for (const p of EVAL_PROVIDERS) expect(await page.textContent('body')).not.toContain(p);

    // Pair 1: "1" picks left, a failure chip, Enter saves.
    await page.keyboard.press('1');
    await expect(page.getByRole('button', { name: '1. Left is better' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByRole('button', { name: 'Floating object' }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Enter');
    await expect(page.getByText('Pair 2 of 2')).toBeVisible();
    for (const p of EVAL_PROVIDERS) expect(await page.textContent('body')).not.toContain(p);

    // Pair 2: "3" tie, Enter saves, then the summary reveals.
    await page.keyboard.press('3');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
    await expect(page.getByText('1 rater, 2 ratings.')).toBeVisible();
    for (const p of EVAL_PROVIDERS) await expect(page.getByRole('cell', { name: p })).toBeVisible();

    expect(bodies).toEqual([
      {
        pair_key: 'syn-case-1:a1|b1',
        left_ref: 'a1',
        right_ref: 'b1',
        choice: 'left',
        scores: {},
        failures: ['floating_object'],
      },
      {
        pair_key: 'syn-case-2:a2|b2',
        left_ref: 'a2',
        right_ref: 'b2',
        choice: 'tie',
        scores: {},
        failures: [],
      },
    ]);
  });

  test('a hidden summary keeps providers off the page', async ({ page, context }) => {
    await signInStaff(context, 'ops');
    await page.route(`${BASE}/pairs/next`, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ state: 'done', rated: 2 }),
      }),
    );
    await page.route(`${BASE}/summary`, (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ state: 'hidden', rated: 2, total: 2 }),
      }),
    );
    await page.goto(`${ADMIN}/ai/eval/${EVAL_RUN_ID}`);
    await expect(page.getByText(/Providers stay hidden/)).toBeVisible();
    for (const p of EVAL_PROVIDERS) expect(await page.textContent('body')).not.toContain(p);
  });

  test('support is not offered the page', async ({ page, context }) => {
    await signInStaff(context, 'support');
    await page.goto(`${ADMIN}/ai/eval`);
    await expect(page.getByText("You don't have access to Tatva AI eval")).toBeVisible();
  });
});
