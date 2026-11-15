import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';

// BF-073 walk in a real browser (project plan-simple-safety, 1440 by 900): a one-floor 3 bedroom
// home on a 40 by 50 ft plot is described and design A is chosen. Then:
// 1. a room is made bigger in words; when the plan's outside walls are lengths the person gave,
//    the preview holds it and "Yes, change the length I gave" is ticked; Apply shows the undo
//    toast; the toast's Undo takes it back and Redo brings it again; "keep the kitchen" is
//    applied and "move the kitchen to the south west" is held with "Stop keeping the Kitchen";
//    after a reload the change and the lock are still there;
// 2. saving is made to fail in the page (the browser database refuses writes): the change stays
//    on screen with "Not saved yet. Retry"; Retry saves it once writes work again.
// Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-simple-safety
// Screenshots go to the BF-073 record folder.
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_SAFETY_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-073';

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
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
const top = (page: Page) => page.getByTestId('simple-top-bar');
const preview = (page: Page) => page.getByTestId('edit-preview');
const tatvaReplies = (page: Page) =>
  conversation(page)
    .locator('li')
    .filter({ hasText: /^Tatva/ });

async function say(page: Page, words: string) {
  const box = conversation(page).getByRole('textbox');
  await expect(conversation(page).getByTestId('composer-hold')).toHaveCount(0);
  await box.fill(words);
  await conversation(page).getByRole('button', { name: 'Send', exact: true }).click();
}

/** The room labels on the plan, to compare one state of the design with another. */
const roomLabels = (page: Page) =>
  page
    .locator('svg[role="application"] text')
    .evaluateAll((els) => els.map((e) => e.textContent ?? '').join('|'));

/**
 * Tries each sentence until a preview can be applied; a measured-length hold is confirmed with the
 * tick. Returns true when the preview was confirmed.
 */
async function previewToApply(page: Page, sentences: string[], shotName?: string) {
  for (const s of sentences) {
    const before = await tatvaReplies(page).count();
    await say(page, s);
    await expect(tatvaReplies(page)).toHaveCount(before + 1);
    const reply = tatvaReplies(page).last();
    if ((await reply.innerText()).includes('By how much?')) {
      await reply.getByRole('button', { name: '1 ft', exact: true }).click();
      await expect(tatvaReplies(page)).toHaveCount(before + 2);
    }
    if (!(await preview(page).isVisible())) continue;
    const apply = preview(page).getByRole('button', { name: 'Apply', exact: true });
    const tick = preview(page).getByRole('checkbox', { name: 'Yes, change the length I gave' });
    let confirmed = false;
    if (!(await apply.isEnabled()) && (await tick.count())) {
      await expect(preview(page).getByTestId('preview-blocked')).toBeVisible();
      await tick.check();
      confirmed = true;
    }
    if (!(await apply.isEnabled())) {
      await preview(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      continue;
    }
    await expect(preview(page).getByText('Checks', { exact: true })).toBeVisible();
    if (shotName) await shot(page, shotName);
    return { apply, confirmed };
  }
  throw new Error('no sentence gave a change the engine could apply');
}

const GROW = [
  'make the living room 1 ft bigger',
  'make the kitchen 1 ft bigger',
  'make bedroom 2 1 ft bigger',
  'make bedroom 3 1 ft bigger',
  'make the dining 1 ft bigger',
  'make bedroom 1 1 ft bigger',
];

async function reopen(page: Page) {
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('button', { name: 'Continue my design' }).click();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
  await expect(page.getByTestId('simple-workspace')).toBeVisible({ timeout: 30_000 });
}

async function expectSaved(top: Locator) {
  await expect(top.getByText('Saved on this device only').first()).toBeVisible({
    timeout: 10_000,
  });
}

test.describe('Preview and failure safety (BF-073)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('preview, Apply, the undo toast, Redo, a held change and a reload', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    const start = await roomLabels(page);

    const { apply } = await previewToApply(page, GROW, 'preview.png');
    await apply.click();
    const toast = page.getByTestId('undo-toast');
    await expect(toast).toBeVisible();
    await expect(toast).toHaveAttribute('role', 'status');
    await expect(toast).toContainText(/^Changed: .+\./);
    await shot(page, 'toast.png');
    await expectSaved(top(page));
    const changed = await roomLabels(page);
    expect(changed).not.toBe(start);
    // The toast's Undo is the top bar's Undo; Redo brings the change back.
    await toast.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(toast).toHaveCount(0);
    await expect.poll(() => roomLabels(page)).toBe(start);
    await top(page).getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => roomLabels(page)).toBe(changed);

    // A kept room holds a change, with its own way forward.
    await say(page, 'keep the kitchen');
    await expect(preview(page)).toContainText('Keep the Kitchen from now on?');
    await preview(page).getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(tatvaReplies(page).last()).toContainText('Tatva will keep this from now on.');
    await say(page, 'move the kitchen to the south west');
    await expect(preview(page)).toBeVisible();
    await expect(preview(page).getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
    await expect(preview(page).getByTestId('preview-blocked')).toBeVisible();
    await expect(
      preview(page).getByRole('button', { name: 'Stop keeping the Kitchen', exact: true }),
    ).toBeVisible();
    await shot(page, 'blocked.png');
    await preview(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expectSaved(top(page));
    await page.waitForTimeout(800);

    // After a reload the applied change and the lock are still there.
    await reopen(page);
    await expect.poll(() => roomLabels(page)).toBe(changed);
    await say(page, 'move the kitchen to the south west');
    await expect(preview(page).getByTestId('preview-blocked')).toBeVisible();
    await expect(
      preview(page).getByRole('button', { name: 'Stop keeping the Kitchen', exact: true }),
    ).toBeVisible();
  });

  test('a failed save keeps the change on screen and Retry saves it', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);
    const start = await roomLabels(page);
    const { apply } = await previewToApply(page, GROW);
    // The browser database (and the localStorage fallback) refuse every write from now on.
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      const proto = IDBObjectStore.prototype;
      // eslint-disable-next-line @typescript-eslint/unbound-method -- restored below
      w.__put = proto.put;
      proto.put = function () {
        throw new DOMException('refused', 'UnknownError');
      };
      // eslint-disable-next-line @typescript-eslint/unbound-method -- restored below
      w.__set = Storage.prototype.setItem;
      Storage.prototype.setItem = function () {
        throw new DOMException('refused', 'UnknownError');
      };
    });
    await apply.click();
    await expect(top(page).getByText('Not saved yet. Retry').first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(tatvaReplies(page).last()).toContainText(
      'Your change is kept on screen but not saved yet.',
    );
    const changed = await roomLabels(page);
    expect(changed).not.toBe(start);
    const retry = page.getByTestId('save-retry');
    await expect(retry).toBeVisible();
    await shot(page, 'not-saved.png');
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      IDBObjectStore.prototype.put = w.__put as typeof IDBObjectStore.prototype.put;
      Storage.prototype.setItem = w.__set as typeof Storage.prototype.setItem;
    });
    await retry.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(retry).toHaveCount(0, { timeout: 10_000 });
    await expectSaved(top(page));
    await page.waitForTimeout(800);
    await reopen(page);
    await expect.poll(() => roomLabels(page)).toBe(changed);
  });
});
