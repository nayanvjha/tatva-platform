import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-011 walk in a real browser: Simple and Advanced modes of the plan editor, on a laptop
// (1440 by 900, project plan-modes) and a phone (Pixel 7, project plan-modes-phone). It opens a
// generated plan, checks that Simple shows only the kept controls, runs axe-core (MPL-2.0,
// D-DS-094) for serious or critical violations, switches to Advanced, reloads, switches back,
// and checks that nothing scrolls sideways at phone width. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on pnpm --filter @tatva/web exec playwright test \
//     --project=plan-modes --project=plan-modes-phone
// Screenshots go to the BF-011 record folder.
const BASE = 'http://localhost:3000';
// Resolved from the web package (Playwright loads this spec as CommonJS, without import.meta).
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_MODES_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-011';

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

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** A plan from the brief wizard's defaults (the rule-based generator, as PS-1 ships it). */
// BF-046: Simple mode's review and layouts steps show no engine choice; screenshots for its record.
const BF046_SHOTS =
  process.env.PLAN_BF046_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-046';

async function openGeneratedPlan(page: Page, bf046Tag?: string) {
  await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
  // BF-012: the Simple home keeps the PS-1 starts under "Other ways to start".
  await page.getByRole('button', { name: 'Other ways to start' }).click();
  await page
    .getByRole('button', { name: /Generate/ })
    .first()
    .click();
  // Step 1 (Describe) is optional; step 2 asks for the plot size.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel(/width/).fill('30');
  await page.getByLabel(/depth/).fill('40');
  // The default rooms, people and preferences, through to the review.
  const generate = page.getByRole('button', { name: /^Generate (\d+ )?layouts$/ });
  for (let i = 0; i < 6 && !(await generate.isVisible()); i++)
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /layout engine/ })).toHaveCount(0);
  await expect(page.getByText(/layout engine/)).toHaveCount(0);
  if (bf046Tag) {
    mkdirSync(BF046_SHOTS, { recursive: true });
    if (bf046Tag === '375') await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: `${BF046_SHOTS}/simple-review-${bf046Tag}.png` });
  }
  await page.getByRole('button', { name: /^Generate (\d+ )?layouts$/ }).click();
  await expect(page.getByText(/layout engine/)).toHaveCount(0);
  if (bf046Tag) await page.screenshot({ path: `${BF046_SHOTS}/simple-layouts-${bf046Tag}.png` });
  await page.getByRole('button', { name: 'Open this layout' }).first().click();
  await expect(page.locator('svg[role="application"]')).toBeVisible();
}

/** BF-012: the Simple home lists saved designs under "Continue my design" ("Open <name>"). */
async function openFromHome(page: Page) {
  await page.getByRole('button', { name: 'Continue my design' }).click();
  await page
    .getByRole('button', { name: /^Open / })
    .first()
    .click();
}

/** The editor's top bar (the site's own banner is a header too). */
const top = (page: Page) =>
  page.locator('header').filter({ has: page.getByRole('textbox', { name: 'Plan name' }) });
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** BF-062: under 768 px the top bar is compact and the rest sits in "Menu". */
const compact = async (page: Page) =>
  (await page.getByTestId('simple-top-bar').getAttribute('data-compact')) === 'true';

/** Presses a workspace control: in the top bar, or in "Menu" on a phone (BF-062). */
async function press(page: Page, name: string) {
  if (await compact(page)) {
    await top(page).getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByTestId('simple-menu').getByRole('button', { name, exact: true }).click();
  } else await btn(page, name).click();
}

/** "Advanced editing"; on a phone it asks first (BF-062, D-BF-0621) and "Open" goes on. */
async function openAdvanced(page: Page) {
  const phone = await compact(page);
  await press(page, 'Advanced editing');
  if (phone)
    await page
      .getByRole('dialog', { name: 'Advanced editing' })
      .getByRole('button', { name: 'Open', exact: true })
      .click();
}

/** Where focus lands back in Simple: "Advanced editing", or "Menu" on a phone (BF-062). */
const simpleSwitch = async (page: Page) =>
  (await compact(page))
    ? top(page).getByRole('button', { name: 'Menu', exact: true })
    : btn(page, 'Advanced editing');

async function expectSimple(page: Page) {
  // BF-060: the simple workspace's top bar ("Get drawings" and "Project"; no "Plans").
  // BF-062: on a phone the bar keeps the name, Undo and Menu; the rest is in Menu.
  await expect(page.getByTestId('simple-workspace')).toBeVisible();
  if (await compact(page)) {
    for (const name of ['Undo', 'Menu'])
      await expect(top(page).getByRole('button', { name, exact: true })).toBeVisible();
    await top(page).getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.getByTestId('simple-menu');
    for (const name of [
      'Redo',
      '2D',
      '3D',
      'Get drawings',
      'Read my plan as a list',
      'Rename',
      'Start a new design',
      'Advanced editing',
    ])
      await expect(menu.getByRole('button', { name, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  } else {
    for (const name of ['Undo', 'Redo', '2D', '3D', 'Get drawings', 'Project', 'Advanced editing'])
      await expect(top(page).getByRole('button', { name, exact: true })).toBeVisible();
    await expect(btn(page, 'Read my plan as a list')).toBeVisible();
  }
  await expect(top(page).getByRole('textbox', { name: 'Plan name' })).toBeVisible();
  for (const name of ['Isometric', 'Walk', 'mm', 'ft', 'Shortcuts', 'Render', 'Share'])
    await expect(btn(page, name)).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toHaveCount(0);
  await expect(page.locator('aside')).toHaveCount(0);
}

test.describe('Simple and Advanced modes (BF-011)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('Simple shows the kept controls, Advanced shows PS-1, and it remembers the mode', async ({
    page,
  }, info) => {
    mkdirSync(SHOTS, { recursive: true });
    const phone = info.project.name.endsWith('phone');
    const tag = phone ? 'pixel7' : '1440';
    await openGeneratedPlan(page, phone ? '375' : '1440');

    // Simple (the default).
    await expectSimple(page);
    await serious(page, 'simple');
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.screenshot({ path: `${SHOTS}/simple-${tag}.png` });

    // The plan as a list opens in a dialog.
    await press(page, 'Read my plan as a list');
    await expect(page.getByRole('dialog').getByTestId('plan-outline')).toBeVisible();
    await serious(page, 'simple plan as a list');
    await page.keyboard.press('Escape');

    // Advanced.
    await openAdvanced(page);
    await expect(btn(page, 'Back to simple view')).toBeFocused();
    for (const name of ['Isometric', 'mm', 'Shortcuts'])
      await expect(btn(page, name)).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();
    // The inspector is a side panel on a laptop and a drawer on a phone.
    await expect(page.locator('aside[aria-label="Inspector"]')).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/advanced-${tag}.png` });

    // Remembers the mode: reload and open the plan again from the home screen.
    await page.reload({ waitUntil: 'load' });
    await openFromHome(page);
    await expect(btn(page, 'Back to simple view')).toBeVisible();
    await expect(btn(page, 'Isometric')).toBeVisible();

    // Back to Simple.
    await btn(page, 'Back to simple view').click();
    await expect(await simpleSwitch(page)).toBeFocused();
    await expectSimple(page);

    if (phone) {
      expect(await noSidewaysScroll(page)).toBe(true);
      // The record also wants 375 px, the narrowest phone width in the brief.
      await page.setViewportSize({ width: 375, height: 812 });
      await expectSimple(page);
      expect(await noSidewaysScroll(page)).toBe(true);
      await page.screenshot({ path: `${SHOTS}/simple-375.png` });
      await openAdvanced(page);
      await page.screenshot({ path: `${SHOTS}/advanced-375.png` });
      await btn(page, 'Back to simple view').click();
    } else {
      // One line on a laptop from 1,024 px: every kept control shares the top row.
      await page.setViewportSize({ width: 1024, height: 768 });
      const ys = await top(page)
        .locator('button, input')
        .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(8);
      await page.screenshot({ path: `${SHOTS}/simple-1024.png` });
    }
  });

  test('remembers the mode: a reload keeps Advanced', async ({ page }) => {
    await openGeneratedPlan(page);
    await expect(page.getByTestId('simple-workspace')).toBeVisible();
    await openAdvanced(page);
    await page.reload({ waitUntil: 'load' });
    await openFromHome(page);
    await expect(btn(page, 'Back to simple view')).toBeVisible();
    await btn(page, 'Back to simple view').click();
    await page.reload({ waitUntil: 'load' });
    await openFromHome(page);
    await expect(page.getByTestId('simple-workspace')).toBeVisible();
    await expect(await simpleSwitch(page)).toBeVisible();
  });
});
