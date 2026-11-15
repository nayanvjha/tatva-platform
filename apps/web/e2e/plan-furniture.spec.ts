import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-090 walk in a real browser at 1440, 768 and 375 px (one project each): open a test plan,
// select a room by keyboard, "Add furniture", place a king-size bed, select it, turn it, see a
// furniture warning, undo the turn. axe-core on the picker (serious and critical fail). Runs with
// the plan specs (PLAN_STUDIO_E2E=on turns PLAN_STUDIO_FURNITURE on in the test server).
// Screenshots go to the record folder.
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_FURNITURE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-090';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: string[] }[] }[];
}

async function serious(page: Page, selector: string) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async (sel) => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.querySelector(sel)!, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      resultTypes: ['violations'],
    });
  }, selector);
  const bad = result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id} (${v.help}) at ${v.nodes.map((n) => n.target.join(' ')).join('; ')}`);
  expect(bad).toEqual([]);
}

test.describe('Generic furniture (BF-090)', () => {
  test('add a bed, turn it, see a warning, undo', async ({ page }, info) => {
    mkdirSync(SHOTS, { recursive: true });
    const w = page.viewportSize()?.width ?? 0;
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${w}-${name}.png` });
    await page.goto(`${BASE}/studio/plan?fixture=grid-50`, { waitUntil: 'load' });
    const canvas = page.locator('svg[role="application"]');
    await expect(canvas).toBeVisible();

    // Select a room by keyboard.
    await canvas.focus();
    await page.keyboard.press('j');
    await page.keyboard.press('Enter');
    const add = page.getByTestId('add-furniture');
    await add.scrollIntoViewIfNeeded();
    await add.click();
    const picker = page.getByTestId('furniture-picker');
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('heading', { name: /^Add furniture to / })).toBeVisible();
    await expect(picker).toContainText(
      'These are generic pieces at standard sizes. They are not real products.',
    );
    await expect(picker.getByText('Generic, not a real product').first()).toBeVisible();
    const box = await picker.getByTestId('furniture-item-bed_king').boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await serious(page, '[data-testid="furniture-picker"]');
    await shot('1-picker');

    // Place a king-size bed.
    await picker.getByTestId('furniture-item-bed_king').click();
    await expect(picker.getByRole('status')).toHaveText('Added King-size bed.');
    const piece = page.locator('polygon[data-kind="furniture"]').first();
    await expect(piece).toHaveAttribute('aria-label', /^King-size bed, generic, /);
    await picker.getByRole('button', { name: 'Close' }).click();

    // Select it and turn it.
    // A pointer press on the outline (the phone's hint bar can sit over it, so it is sent to the
    // piece itself rather than clicked at a screen point).
    await piece.dispatchEvent('pointerdown', {
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: 'mouse',
      isPrimary: true,
    });
    await piece.dispatchEvent('pointerup', { button: 0, pointerId: 1, pointerType: 'mouse' });
    const panel = page.getByTestId('furniture-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Generic, not a real product');
    await expect(panel).toContainText('0 degrees');
    await panel.getByRole('button', { name: 'Turn', exact: true }).click();
    await expect(panel).toContainText('90 degrees');
    await expect(page.locator('[data-testid="furniture-zone"]').first()).toBeAttached();
    // A furniture warning on the piece (walking space, wall or door).
    await expect(
      panel
        .getByText(/Not enough walking space|A piece goes through a wall|A piece blocks a door/)
        .first(),
    ).toBeVisible();
    await shot('2-turned-with-warning');

    // Undo the turn (one step).
    await canvas.focus();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect(panel).toContainText('0 degrees');
    await shot('3-undone');

    // 3D: the same plan, the bed as a box; its label shows on focus.
    if (w >= 1024) {
      await page.getByRole('button', { name: '3D', exact: true }).click();
      const list = page.getByRole('list', { name: 'Furniture in 3D' });
      await expect(list).toBeVisible();
      await list.getByRole('button', { name: 'King-size bed' }).focus();
      await expect(page.getByTestId('furniture-3d-label')).toHaveText('King-size bed');
      await shot('4-3d');
    }
    void info;
  });
});
