import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// DS-030 accessibility script in a real browser: axe-core (MPL-2.0, D-DS-094) on each editor
// state, failing on serious or critical violations (contrast and target size included here, as
// jsdom cannot measure them), plus keyboard-only flows: focus order, canvas keyboard selection,
// the context menu by keyboard, and no trap in any dialog. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_A11Y=1 pnpm --filter @tatva/web exec playwright test --project=plan-a11y
// The jsdom versions run on every check (src/components/plan-studio/a11y/*.test.tsx).
const BASE = 'http://localhost:3000';
// Resolved from the web package (Playwright loads this spec as CommonJS, without import.meta).
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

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

async function openSample(page: Page) {
  await page.goto(`${BASE}/studio/plan?fixture=grid-50`, { waitUntil: 'load' });
  await expect(page.locator('svg[role="application"]')).toBeVisible();
}

test.describe('Plan Studio accessibility (DS-030)', () => {
  test.skip(!process.env.PLAN_A11Y, 'set PLAN_A11Y=1 (and PLAN_STUDIO_E2E=on) to run');

  test('home, wizard and editor states have no serious or critical violations', async ({
    page,
  }) => {
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await serious(page, 'home');
    await openSample(page);
    await serious(page, 'editor');
    for (const tab of ['Checks', 'Status', 'Quantities', 'Versions', 'Layers', 'Plan list']) {
      await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
      await serious(page, `left panel ${tab}`);
    }
    await page.getByRole('button', { name: 'Shortcuts' }).click();
    await serious(page, 'shortcut sheet');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Export' }).click();
    await serious(page, 'export dialog');
    await page.keyboard.press('Escape');
    await page.locator('svg[role="application"]').focus();
    await page.keyboard.press('j');
    await page.keyboard.press('Enter');
    await serious(page, 'room selected');
    await page.keyboard.press('Shift+F10');
    await serious(page, 'context menu');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await serious(page, '3D view');
  });

  test('focus order: skip link, top bar, left panel, plan, inspector, toolbar', async ({
    page,
  }) => {
    await openSample(page);
    // The site frame's own skip link (PublicShell) now comes before the editor's: it jumps to
    // <main id="content">, which is where the editor's "Skip to the plan" link sits first.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#content')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to the plan', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('svg[role="application"]')).toBeFocused();
    // Shift+Tab from the plan reaches the left panel, Tab after the plan reaches the inspector.
    const order: string[] = [];
    // Scoped to main: the site frame's own header (SiteHeader) now carries a "Menu" button of
    // its own (the narrow-viewport nav sheet trigger, present in the DOM at any width), so a bare
    // 'header button' no longer reaches the editor's first button (the "Plans" back button).
    await page.locator('main header button').first().focus();
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press('Tab');
      const where = await page.evaluate(() => {
        const el = document.activeElement;
        return (
          el?.closest('header, aside, main, footer')?.tagName.toLowerCase() ??
          el?.tagName.toLowerCase() ??
          ''
        );
      });
      if (order[order.length - 1] !== where) order.push(where);
    }
    expect(order.slice(0, 5)).toEqual(['header', 'aside', 'main', 'aside', 'footer']);
  });

  test('keyboard only: select, rename, nudge, undo, menu, sheet, and leave every dialog', async ({
    page,
  }) => {
    await openSample(page);
    const svg = page.locator('svg[role="application"]');
    await svg.focus();
    await page.keyboard.press('j');
    await expect(svg).toHaveAttribute('aria-activedescendant', /room/);
    await page.keyboard.press('Enter');
    const name = page.getByRole('complementary', { name: 'Inspector' }).getByLabel('Name');
    await name.focus();
    await name.fill('Hall by keyboard');
    await page.keyboard.press('Tab');
    await svg.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Control+z');
    await expect(page.locator('[data-live="polite"]')).toContainText('Undone');
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(svg).toBeFocused();
    // Not 'Shift+/': Playwright holds Shift and presses the bare Slash key, so the event's `key`
    // stays '/' instead of becoming '?' as a real keyboard produces. Pressing '?' directly asks
    // Playwright to work out the shifted key itself, matching what the app's handler reads.
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(svg).toBeFocused();
    await page.getByRole('button', { name: 'Export' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // Tab stays inside the dialog (no trap out of it), Escape leaves it.
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Export' })).toBeFocused();
  });
});
