import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-032 walk in a real browser: confirm and correct, for script 3 of BF-021, as a right panel on
// a laptop (1440 by 900, project plan-confirm) and a bottom sheet on a phone (Pixel 7, project
// plan-confirm-phone). After the questions, the confirm card is changed line by line (the plot to
// 30 x 50 ft, then Vastu), "Looks right, make my designs" shows the option cards (BF-050), one is chosen, and the
// plan opens in the editor in Simple mode; Project, "Start a new design" (BF-060) and a reload both find it under "Continue my design". It
// runs axe-core (MPL-2.0, D-DS-094) for serious or critical violations and checks that the word
// "AI" appears only inside the exact honesty labels. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-confirm --project=plan-confirm-phone
// Screenshots go to the BF-032 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_CONFIRM_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-032';
const RULE_LABEL = "Understood by Tatva's rule-based reader (not Tatva AI)";
const LABELS = [
  RULE_LABEL,
  'Suggested by Tatva AI. Check before applying',
  "From Tatva's rule table",
  "Explained by Tatva AI from Tatva's rule table",
  "Made by Tatva's layout rules (not Tatva AI)",
];

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Document, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document, {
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

/** The same rule as `assertNoAiWord`: remove the exact labels, then no "AI" may remain. */
async function noAiWord(page: Page) {
  const text = await page.evaluate(() => document.body.innerText);
  let rest = text;
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const phone = (name: string) => name.endsWith('-phone');

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

const SENTENCE = 'A two-floor house on a 30 by 40 feet plot, east facing';

test.describe('Confirm and correct (BF-032)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
  });

  test('script 3: change the plot and Vastu, make designs, choose one, continue later', async ({
    page,
  }, info) => {
    test.setTimeout(180_000);
    const onPhone = phone(info.project.name);
    await page
      .getByRole('textbox', { name: 'Describe your home in your own words' })
      .fill(SENTENCE);
    await page.getByRole('button', { name: 'Start my design' }).click();

    const region = page.getByRole('region', { name: 'Conversation', exact: true });
    const log = page.getByRole('log', { name: 'Conversation with Tatva' });
    await expect(log).toContainText(SENTENCE);
    await page.getByRole('button', { name: 'Two floors (ground and first)', exact: true }).click();
    await page.getByRole('button', { name: '3 bedrooms', exact: true }).click();
    // BF-193: the Vastu question, skipped, so the card keeps "Add vastu".
    await page.getByRole('button', { name: "I'm not sure", exact: true }).click();
    await page.getByRole('button', { name: 'Make my designs' }).click();

    const go = page.getByRole('button', { name: 'Looks right, make my designs' });
    await expect(go).toBeVisible();
    const plotLine = log
      .locator('li[data-badge]')
      .filter({ hasText: /^Plot: / })
      .last();
    await expect(plotLine).toContainText('Plot: 30 ft x 40 ft');
    await noAiWord(page);
    await serious(page, 'confirm card');
    if (onPhone) {
      await page.setViewportSize({ width: 375, height: 812 });
      expect(await noSidewaysScroll(page)).toBe(true);
      await page.getByRole('button', { name: 'Show more', exact: true }).click();
      await plotLine.scrollIntoViewIfNeeded();
      await shot(page, 'card-view-375.png');
    } else {
      await plotLine.scrollIntoViewIfNeeded();
      await shot(page, 'card-view-1440.png');
    }

    // Change the plot to 30 x 50 ft.
    const change = page.getByRole('button', { name: 'Change plot size' });
    await change.click();
    if (onPhone) await expect(region).toHaveAttribute('data-sheet', 'full');
    const width = page.getByRole('textbox', { name: 'Width (ft)' });
    const depth = page.getByRole('textbox', { name: 'Depth (ft)' });
    await expect(width).toBeFocused();
    await expect(width).toHaveAttribute('inputmode', 'decimal');
    // Out of bounds first: an inline error, nothing saved.
    await depth.fill('500');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(log.locator('form [role="alert"]')).toHaveText(
      'Please give a size between 10 ft and 196 ft.',
    );
    await depth.fill('50');
    await serious(page, 'plot editor');
    await shot(page, onPhone ? 'card-edit-375.png' : 'card-edit-1440.png');
    const saves = await page.getByRole('button', { name: 'Save', exact: true }).boundingBox();
    expect(saves?.height ?? 0).toBeGreaterThanOrEqual(44);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(change).toBeFocused();
    await expect(plotLine).toContainText('Plot: 30 ft x 50 ft');
    await expect(plotLine).toContainText('You said');

    // Change Vastu (facing is known, so no new question).
    await page.getByRole('button', { name: 'Add vastu' }).click();
    await page.getByRole('radio', { name: 'Consider Vastu where practical' }).check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const vastuLine = log
      .locator('li[data-badge]')
      .filter({ hasText: /^Vastu/ })
      .last();
    await expect(vastuLine).toContainText('Vastu: consider Vastu where practical');
    await expect(vastuLine).toContainText('You said');
    await expect(page.locator('[data-open="true"]')).toHaveCount(0);

    // Reload keeps the edits.
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await page.getByRole('button', { name: 'Continue where I left off' }).click();
    await expect(
      log
        .locator('li[data-badge]')
        .filter({ hasText: /^Plot: / })
        .last(),
    ).toContainText('Plot: 30 ft x 50 ft');

    await page.getByRole('button', { name: 'Looks right, make my designs' }).click();
    // BF-050: the layouts now show as option cards beside the conversation.
    const openLayout = page.getByRole('button', { name: 'Choose design A' });
    await expect(openLayout).toBeVisible({ timeout: 120_000 });
    await expect(openLayout).toBeEnabled();
    await noAiWord(page);
    await serious(page, 'layouts');
    await openLayout.click();

    // The editor, in Simple mode.
    await expect(page.getByRole('textbox', { name: 'Plan name' })).toBeVisible({ timeout: 30_000 });
    // BF-062: on a phone "Advanced editing" is in "Menu".
    const phoneBar =
      (await page.getByTestId('simple-top-bar').getAttribute('data-compact')) === 'true';
    await expect(
      page
        .getByTestId('simple-top-bar')
        .getByRole('button', { name: phoneBar ? 'Menu' : 'Advanced editing', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toHaveCount(0);
    await noAiWord(page);

    // BF-060: Home is reached through Project, "Start a new design"; the plan is under
    // "Continue my design" there.
    if (phoneBar) {
      await page.getByTestId('simple-top-bar').getByRole('button', { name: 'Menu' }).click();
      await page
        .getByTestId('simple-menu')
        .getByRole('button', { name: 'Start a new design' })
        .click();
    } else {
      await page.getByTestId('simple-top-bar').getByRole('button', { name: 'Project' }).click();
      await page
        .getByRole('menu', { name: 'Project' })
        .getByRole('menuitem', { name: 'Start a new design' })
        .click();
    }
    await page
      .getByRole('dialog', { name: 'Start a new design' })
      .getByRole('button', { name: 'Start a new design' })
      .click();
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await expect(page.getByRole('button', { name: /^Open / }).first()).toBeVisible();

    // After a reload the plan is still under "Continue my design".
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Continue my design' }).click();
    await expect(page.getByRole('button', { name: /^Open / }).first()).toBeVisible();
    await serious(page, 'home with the new design');
  });
});
