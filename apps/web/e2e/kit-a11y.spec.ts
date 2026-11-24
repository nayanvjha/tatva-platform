import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { signInStaff } from './session';

// G-01: axe-core on the console kit page in each state of the new @tatva/ui-web primitives,
// failing on serious or critical violations (contrast and target size included, which jsdom
// cannot measure). Runs in the default desktop and mobile projects.
const KIT = 'http://admin.localhost:3000/kit';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, label: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.querySelector('[data-testid="primitives-kit"]') ?? document.body, {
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

test.describe('web kit primitives accessibility (G-01)', () => {
  test.beforeEach(async ({ context }) => signInStaff(context));

  test('the page is pinned light while the dark theme is off', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(KIT);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).not.toBe('rgb(30, 29, 26)');
  });

  test('rest, tooltip, menu, context menu, popover, sheet and toast states pass axe', async ({
    page,
  }) => {
    // Seven axe runs in one walk: allow three times the default timeout.
    test.slow();
    await page.goto(KIT);
    const kit = page.getByTestId('primitives-kit');
    await expect(kit).toBeVisible();
    await serious(page, 'rest');

    await kit.getByRole('button', { name: 'Undo', description: 'Ctrl+Z' }).focus();
    await expect(kit.getByRole('tooltip', { name: /Undo/ })).toBeVisible();
    await serious(page, 'tooltip');
    await page.keyboard.press('Escape');

    const menuButton = kit.getByRole('button', { name: 'Room actions' });
    await menuButton.click();
    const menu = page.getByRole('menu', { name: 'Room actions' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Copy/ })).toBeFocused();
    await serious(page, 'menu');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(menuButton).toBeFocused();

    const target = kit.getByRole('button', { name: /Right click here/ });
    await target.focus();
    await page.keyboard.press('Shift+F10');
    await expect(page.getByRole('menu', { name: 'Plan actions' })).toBeVisible();
    await serious(page, 'context menu');
    await page.keyboard.press('Escape');

    await kit.getByRole('button', { name: 'Filter' }).click();
    await expect(page.getByRole('dialog', { name: 'Filter' })).toBeVisible();
    await serious(page, 'popover');
    await page.keyboard.press('Escape');

    await kit.getByRole('button', { name: 'Open side sheet' }).click();
    const sheet = page.getByRole('dialog', { name: 'Room details' });
    await expect(sheet).toBeVisible();
    await serious(page, 'sheet');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();

    await kit.getByRole('button', { name: 'Show toast with Undo' }).click();
    await expect(kit.getByRole('status').filter({ hasText: 'Changed: wall moved.' })).toBeVisible();
    await serious(page, 'toast');
  });

  test('ImageFrame reserves its ratio and shows the missing state', async ({ page }) => {
    await page.goto(KIT);
    const kit = page.getByTestId('primitives-kit');
    // Frames load lazily: bring the broken one into view so the browser tries it.
    await kit.locator('figure', { hasText: 'Missing image state' }).scrollIntoViewIfNeeded();
    await expect(kit.getByText('Kitchen render could not load')).toBeVisible();
    const box = await kit.locator('figure[data-ratio="wide"] > div').first().boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round((box!.width / box!.height) * 100) / 100).toBeCloseTo(16 / 9, 1);
  });
});
