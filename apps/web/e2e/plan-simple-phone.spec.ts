import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-062 walk in a real browser: the simple workspace under 768 px, at 375 by 812 with touch
// (project plan-simple-phone-375) and on a Pixel 7 (project plan-simple-phone-pixel). A one-floor
// 3 bedroom home on a 40 by 50 ft plot is described and design A is chosen. Checks: the compact
// top bar (name, Undo, Menu); nothing scrolls sideways at 375, 390 and 412 px; every visible
// button is at least 44 by 44 px; one finger pans and adds no wall (real touch through the
// Chrome DevTools protocol); a tap on a room raises the sheet to half and shows the room there;
// the menu holds the moved controls; axe-core (MPL-2.0, D-DS-094) finds no serious or critical
// violation at 375 px with the sheet at half height. Run with all three switches on:
//   PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on PLAN_GENERATOR_V2_E2E=on pnpm --filter @tatva/web \
//     exec playwright test --project='plan-simple-phone-*'
// Screenshots go to the BF-062 record folder.
const BASE = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const SHOTS =
  process.env.PLAN_PHONE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-062';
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

/**
 * `document.documentElement.scrollWidth` equals the viewport width: nothing scrolls sideways.
 * The workspace is a fixed box, which clips rather than scrolls, so no element of it (outside
 * the plan drawing) may reach past the screen's edges either.
 */
const scrollWidthIsViewport = (page: Page) =>
  page.evaluate(() => {
    if (document.documentElement.scrollWidth !== window.innerWidth) return false;
    const ws = document.querySelector('[data-testid="simple-workspace"]');
    if (!ws) return true;
    const out = [...ws.querySelectorAll('*')].filter((el) => {
      if (el.closest('svg')) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      return r.left < -1 || r.right > window.innerWidth + 1;
    });
    return out.length === 0;
  });

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, name) });
}

/** Every visible button on the page, with its box, that is smaller than 44 by 44 px. */
const smallButtons = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('button')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        const s = getComputedStyle(b);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
      })
      .map((b) => {
        const r = b.getBoundingClientRect();
        return {
          name: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim(),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      })
      .filter((b) => b.w < 44 || b.h < 44),
  );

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
const sheet = (page: Page) => page.locator('section[data-layout="sheet"]');
const canvas = (page: Page) => page.locator('svg[role="application"]');
const viewBox = (page: Page) =>
  canvas(page)
    .getAttribute('viewBox')
    .then((v) => v!.split(' ').map(Number));
/** The walls as drawn: their count and their outlines. */
const walls = (page: Page) =>
  page
    .locator('polygon[data-kind="wall"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('points') ?? ''));

/** The plan's visible area: below the top bar and above the sheet's peek. */
async function planArea(page: Page) {
  const main = (await page.getByTestId('simple-workspace').locator('main').boundingBox())!;
  const peek = (await sheet(page).boundingBox())!;
  return {
    x0: main.x,
    x1: main.x + main.width,
    y0: main.y,
    y1: Math.min(main.y + main.height, peek.y),
  };
}

/** One real finger dragged across the screen (Chrome turns these into touch pointer events). */
async function oneFingerDrag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= 8; i++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + (dx * i) / 8, y: from.y + (dy * i) / 8 }],
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test.describe('Simple workspace on a phone (BF-062)', () => {
  test.skip(
    process.env.PLAN_STUDIO_SIMPLE_E2E !== 'on',
    'set PLAN_STUDIO_E2E=on PLAN_STUDIO_SIMPLE_E2E=on to run',
  );

  test('compact bar, no sideways scroll, 44 px targets, one finger pans, tap shows the room', async ({
    page,
  }, info) => {
    test.setTimeout(240_000);
    const tag = info.project.name.endsWith('375') ? '375' : 'pixel';
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.evaluate(() => window.localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await chooseDesign(page);

    // The compact top bar: the name, Undo and Menu; the rest is in the menu.
    await expect(top(page)).toHaveAttribute('data-compact', 'true');
    const controls = await top(page)
      .locator('button, input')
      .evaluateAll((els) =>
        els
          .filter((e) => e.getBoundingClientRect().width > 0)
          .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()),
      );
    expect(controls).toEqual(['Plan name', 'Undo', 'Menu']);
    await expect(sheet(page)).toHaveAttribute('data-sheet', 'peek');
    await expect(sheet(page)).toHaveAttribute('aria-label', 'Conversation with Tatva');
    await expect(page.getByTestId('checks-pill')).toBeVisible();
    for (const name of ['Zoom in', 'Zoom out', 'Fit to screen'])
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    // The plan ends where the sheet's peek begins.
    const main = (await page.getByTestId('simple-workspace').locator('main').boundingBox())!;
    const peek = (await sheet(page).boundingBox())!;
    expect(Math.abs(main.y + main.height - peek.y)).toBeLessThan(4);

    // Nothing scrolls sideways (375 and 390 px in one project, 412 px on the Pixel 7).
    expect(await scrollWidthIsViewport(page)).toBe(true);
    if (tag === '375') {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(top(page)).toHaveAttribute('data-compact', 'true');
      expect(await scrollWidthIsViewport(page)).toBe(true);
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(top(page)).toHaveAttribute('data-compact', 'true');
    }
    expect(await smallButtons(page)).toEqual([]);
    await noAiWord(page);
    await shot(page, `${tag}-peek.png`);

    // One finger pans the plan: the view moves and no wall is added or moved.
    const before = await walls(page);
    const v0 = await viewBox(page);
    const area = await planArea(page);
    const mid = { x: (area.x0 + area.x1) / 2, y: (area.y0 + area.y1) / 2 };
    await oneFingerDrag(page, mid, -80, 40);
    await expect.poll(async () => (await viewBox(page))[0]).not.toBe(v0[0]);
    const v1 = await viewBox(page);
    expect(v1[2]).toBeCloseTo(v0[2]!, 3);
    expect(v1[0]!).toBeGreaterThan(v0[0]!);
    expect(await walls(page)).toEqual(before);
    await page.getByRole('button', { name: 'Fit to screen', exact: true }).click();

    // A tap on a room shows it at the top of the sheet, which rises to half height.
    const target = await page.locator('polygon[data-kind="room"]').evaluateAll(
      (els, a) => {
        for (const el of els) {
          const r = el.getBoundingClientRect();
          const x = r.x + r.width / 2;
          const y = r.y + r.height / 2;
          if (x < a.x0 + 8 || x > a.x1 - 160 || y < a.y0 + 60 || y > a.y1 - 8) continue;
          if (document.elementFromPoint(x, y) === el) return { x, y };
        }
        return null;
      },
      await planArea(page),
    );
    expect(target).not.toBeNull();
    await page.touchscreen.tap(target!.x, target!.y);
    await expect(sheet(page)).toHaveAttribute('data-sheet', 'half');
    await expect(page.getByTestId('selected-thing-slot')).toBeVisible();
    expect(await walls(page)).toEqual(before);
    expect(await scrollWidthIsViewport(page)).toBe(true);
    expect(await smallButtons(page)).toEqual([]);
    await noAiWord(page);
    if (tag === '375') await serious(page, 'phone 375, sheet at half');
    await shot(page, `${tag}-half-card.png`);

    // A tap on empty space clears it, and the sheet goes back to peek.
    const empty = await planArea(page);
    await page.touchscreen.tap(empty.x0 + 6, empty.y1 - 6);
    await expect(page.getByTestId('selected-thing-slot')).toHaveCount(0);
    await expect(sheet(page)).toHaveAttribute('data-sheet', 'peek');

    // The menu: the moved controls as a list of buttons; Escape returns focus to Menu.
    const menuButton = top(page).getByRole('button', { name: 'Menu', exact: true });
    await menuButton.click();
    const menu = page.getByTestId('simple-menu');
    await expect(menu).toBeVisible();
    await expect(menu.locator('li button')).toHaveText([
      'Redo',
      '2D',
      '3D',
      'Get drawings',
      'Read my plan as a list',
      'Rename',
      'Download my project',
      'Open a project file',
      'Check report',
      'What will it take to build?',
      'Start a new design',
      'Advanced editing',
    ]);
    expect(await smallButtons(page)).toEqual([]);
    expect(await scrollWidthIsViewport(page)).toBe(true);
    await shot(page, `${tag}-menu.png`);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(menuButton).toBeFocused();

    // 3D through the menu; BF-150 (D-BF-1505): on a phone 3D is full screen over the top bar,
    // and "Back to plan" returns to the plan.
    await menuButton.click();
    await menu.getByRole('button', { name: '3D', exact: true }).click();
    await expect(canvas(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to plan', exact: true }).click();
    await expect(canvas(page)).toBeVisible();

    // Advanced editing asks first on a phone; "Stay in simple view" keeps the workspace.
    await menuButton.click();
    await menu.getByRole('button', { name: 'Advanced editing', exact: true }).click();
    const note = page.getByRole('dialog', { name: 'Advanced editing' });
    await expect(note).toContainText(
      'Advanced editing works best on a laptop or tablet. Open it anyway?',
    );
    await note.getByRole('button', { name: 'Stay in simple view' }).click();
    await expect(page.getByTestId('simple-workspace')).toBeVisible();
    expect(await scrollWidthIsViewport(page)).toBe(true);
  });
});
