import { expect, type Locator, type Page, test } from '@playwright/test';

// MVP-T20 walk in a real browser at 1440 px: place a king-size bed, drag it on the canvas (a ghost
// of where it will land and the live furniture checks while it moves), release, undo the drag,
// resize it from the inspector, undo the resize. Runs with the plan specs (PLAN_STUDIO_E2E=on turns
// PLAN_STUDIO_FURNITURE on in the test server); CI runs it in the plan step.
const BASE = 'http://localhost:3000';
const UNDO = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';

async function placeBed(page: Page): Promise<Locator> {
  await page.goto(`${BASE}/studio/plan?fixture=grid-50`, { waitUntil: 'load' });
  const canvas = page.locator('svg[role="application"]');
  await expect(canvas).toBeVisible();
  await canvas.focus();
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  const add = page.getByTestId('add-furniture');
  await add.scrollIntoViewIfNeeded();
  await add.click();
  const picker = page.getByTestId('furniture-picker');
  await picker.getByTestId('furniture-item-bed_king').click();
  await expect(picker.getByRole('status')).toHaveText('Added King-size bed.');
  await picker.getByRole('button', { name: 'Close' }).click();
  const piece = page.locator('polygon[data-kind="furniture"]').first();
  await expect(piece).toHaveAttribute('aria-label', /^King-size bed, generic, /);
  return piece;
}

test.describe('Furniture drag and resize (MVP-T20)', () => {
  test('drag a bed with a ghost and live checks, undo; resize it, undo', async ({ page }) => {
    const piece = await placeBed(page);
    const before = await piece.getAttribute('points');

    // Drag with a real mouse: press on the piece, move in small steps, release.
    const box = (await piece.boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 10, { steps: 6 });
    // While it moves: a ghost shows where it will land.
    await expect(page.getByTestId('furniture-drag-ghost')).toBeAttached();
    // Push it hard against a wall: the live checks say so before the release.
    await page.mouse.move(from.x - box.width * 4, from.y, { steps: 10 });
    await expect(
      page.locator('p[role="status"]').filter({ hasText: /wall|walking space|door/i }),
    ).toBeVisible();
    // Back to a clear spot, then release.
    await page.mouse.move(from.x + 40, from.y + 10, { steps: 10 });
    await page.mouse.up();
    await expect(page.getByTestId('furniture-drag-ghost')).toHaveCount(0);
    await expect(piece).not.toHaveAttribute('points', before!);
    const panel = page.getByTestId('furniture-panel');
    await expect(panel).toBeVisible();

    // One undo puts it back exactly.
    await page.locator('svg[role="application"]').focus();
    await page.keyboard.press(UNDO);
    await expect(piece).toHaveAttribute('points', before!);

    // Resize from the inspector: one command, one undo step.
    await expect(panel).toContainText('1,850 x 2,050 mm');
    await panel.getByRole('button', { name: 'Resize', exact: true }).click();
    const form = panel.getByRole('group', { name: 'Resize' });
    await form.getByLabel('Width').fill('1,600 mm');
    await form.getByLabel('Depth').fill('2,000 mm');
    await form.getByRole('button', { name: 'Apply size' }).click();
    await expect(panel).toContainText('1,600 x 2,000 mm');
    await expect(panel).toContainText('Resized on the plan');
    // Out of range: says why and changes nothing.
    await form.getByLabel('Width').fill('20 mm');
    await form.getByRole('button', { name: 'Apply size' }).click();
    await expect(form.getByRole('alert')).toHaveText('Width and depth go from 100 mm to 6,000 mm.');
    await expect(panel).toContainText('1,600 x 2,000 mm');
    await page.locator('svg[role="application"]').focus();
    await page.keyboard.press(UNDO);
    await expect(panel).toContainText('1,850 x 2,050 mm');
  });
});
