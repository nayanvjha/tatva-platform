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
    // G-03: the studio sits in the public site frame, so the site's own skip link comes first
    // (WCAG 2.4.1) and the site header follows it. The first stop inside the page's content
    // (`#content`) must be the studio's "Skip to the plan", before any studio control.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content', exact: true })).toBeFocused();
    const inContent = () => page.evaluate(() => !!document.activeElement?.closest('#content'));
    for (let i = 0; i < 40 && !(await inContent()); i++) await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to the plan', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('svg[role="application"]')).toBeFocused();
    // From the studio's top bar, Tab reaches the left panel, the plan, the inspector, the toolbar.
    const order: string[] = [];
    await page.locator('#content header button').first().focus();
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
    // `?` is the key a keyboard reports for Shift+/ (US layout); Playwright's 'Shift+/' sends
    // key '/' with Shift held, which no browser does, so the key itself is pressed here.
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
