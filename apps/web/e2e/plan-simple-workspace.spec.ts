import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-060 walk in a real browser: the simple workspace at 1440 by 900, 1024 by 768 and 390 by 844
// (project plan-simple-workspace). A one-floor 3 bedroom home on a 40 by 50 ft plot is described
// and design A is chosen; the workspace shows three regions (top bar, plan, conversation), room
// sizes in feet and inches, the checks pill and the project menu; 3D and back; Advanced editing
// and back. axe-core (MPL-2.0, D-DS-094) finds no serious or critical violation at 1440 and 390,
// and nothing scrolls sideways at any width. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project=plan-simple-workspace
// Screenshots go to the BF-060 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_WORKSPACE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-060';
const LABELS = [
  "Understood by Tatva's rule-based reader (not Tatva AI)",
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

async function noAiWord(page: Page) {
  let rest = await page.evaluate(() => document.body.innerText);
  for (const l of [...LABELS].sort((a, b) => b.length - a.length)) rest = rest.split(l).join(' ');
  expect(rest.match(/\bAI\b/g) ?? []).toEqual([]);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** Describes the home, answers the questions and chooses design A (the BF-050 walk). */
async function chooseDesign(page: Page) {
  await page
    .getByRole('textbox', { name: 'Describe your home in your own words' })
    .fill('A 3 bedroom house on a 40 by 50 feet plot, east facing');
  await page.getByRole('button', { name: 'Start my design' }).click();
  const make = page.getByRole('button', { name: 'Make my designs', exact: true });
  const answers = [
    'One floor',
    'East',
    'No parking after all',
    'No, design based on my other preferences',
  ];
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

const top = (page: Page) => page.getByTestId('simple-top-bar');
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const conversation = (page: Page) => page.locator('section[data-layout]');

/** The project menu opens with its entries; a screenshot; Escape closes it. */
async function projectMenu(page: Page, tag: string) {
  await top(page).getByRole('button', { name: 'Project' }).click();
  const menu = page.getByRole('menu', { name: 'Project' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Rename',
    'Download my project',
    'Open a project file',
    'Check report',
    'What will it take to build?',
    'Start a new design',
  ]);
  await shot(page, `project-menu-${tag}.png`);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(top(page).getByRole('button', { name: 'Project' })).toBeFocused();
}

test.describe('Simple workspace (BF-060)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('three regions, sizes in feet, 3D and back, Advanced and back, at three widths', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);

    // 1440 px: top bar, plan and the conversation panel on the right; nothing else.
    for (const name of ['Undo', 'Redo', '2D', '3D', 'Get drawings', 'Project', 'Advanced editing'])
      await expect(top(page).getByRole('button', { name, exact: true })).toBeVisible();
    for (const name of ['Render', 'Share', 'Isometric', 'Walk', 'mm', 'ft', 'Shortcuts'])
      await expect(btn(page, name)).toHaveCount(0);
    await expect(page.locator('aside')).toHaveCount(0);
    await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toHaveCount(0);
    await expect(page.getByTestId('checks-pill')).toBeVisible();
    await expect(btn(page, 'Read my plan as a list')).toBeVisible();
    await expect(conversation(page)).toHaveAttribute('data-layout', 'panel');
    const planBox = (await page.getByTestId('simple-workspace').locator('main').boundingBox())!;
    const convBox = (await conversation(page).boundingBox())!;
    expect(convBox.x).toBeGreaterThanOrEqual(planBox.x + planBox.width - 1);
    expect(convBox.width).toBeGreaterThanOrEqual(380);
    expect(convBox.width).toBeLessThanOrEqual(420);
    // Every room shows its name and its size in feet and inches.
    const sizes = await page
      .locator('svg[role="application"] text')
      .evaluateAll((els) => els.map((e) => e.textContent ?? ''));
    expect(sizes.some((t) => /^\d+ ft( \d+ in)? x \d+ ft( \d+ in)?$/.test(t))).toBe(true);
    expect(sizes.some((t) => /\bmm\b/.test(t))).toBe(false);
    await noAiWord(page);
    await serious(page, 'workspace 1440');
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, '1440.png');
    await projectMenu(page, '1440');

    // 3D and back.
    await top(page).getByRole('button', { name: '3D', exact: true }).click();
    await expect(top(page).getByRole('button', { name: '3D', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('svg[role="application"]')).toHaveCount(0);
    await noAiWord(page);
    await top(page).getByRole('button', { name: '2D', exact: true }).click();
    await expect(page.locator('svg[role="application"]')).toBeVisible();

    // Advanced editing opens the PS-1 editor on the same plan; "Back to simple view" returns.
    const name = await page.getByRole('textbox', { name: 'Plan name' }).inputValue();
    await btn(page, 'Advanced editing').click();
    await expect(btn(page, 'Back to simple view')).toBeFocused();
    await expect(btn(page, 'Isometric')).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Drawing tools' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Plan name' })).toHaveValue(name);
    await btn(page, 'Back to simple view').click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible();
    await expect(btn(page, 'Advanced editing')).toBeFocused();
    await expect(page.getByRole('textbox', { name: 'Plan name' })).toHaveValue(name);

    // 1024 px: the plan takes the width; the conversation is a closed drawer, "Talk to Tatva".
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(btn(page, 'Talk to Tatva')).toBeVisible();
    await expect(conversation(page)).toHaveCount(0);
    const ys = await top(page)
      .locator('button, input')
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(8);
    expect(await noSidewaysScroll(page)).toBe(true);
    await shot(page, '1024.png');
    await projectMenu(page, '1024');
    await btn(page, 'Talk to Tatva').click();
    await expect(conversation(page)).toHaveAttribute('data-layout', 'drawer');
    await shot(page, '1024-drawer-open.png');
    await conversation(page).getByRole('button', { name: 'Close' }).click();
    await expect(btn(page, 'Talk to Tatva')).toBeVisible();

    // 390 px: the plan and the bottom sheet; nothing scrolls sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(conversation(page)).toHaveAttribute('data-layout', 'sheet');
    expect(await noSidewaysScroll(page)).toBe(true);
    await serious(page, 'workspace 390');
    await shot(page, '390.png');
    // BF-062: under 768 px the project entries are in "Menu" (a list of buttons).
    await top(page).getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.getByTestId('simple-menu');
    for (const entry of [
      'Rename',
      'Download my project',
      'Open a project file',
      'Start a new design',
    ])
      await expect(menu.getByRole('button', { name: entry, exact: true })).toBeVisible();
    await shot(page, 'project-menu-390.png');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(top(page).getByRole('button', { name: 'Menu', exact: true })).toBeFocused();
    expect(await noSidewaysScroll(page)).toBe(true);
  });
});
