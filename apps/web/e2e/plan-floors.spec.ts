import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// DS-015 walk (section 7) in a real browser at 1440 by 900: a ground floor box, a first floor
// copying the outer walls, a straight stair, its opening above, the riser count and the checks,
// the ghost toggle, floors switched from the keyboard, the first floor's SVG, and a reload from
// device storage. Screenshots go to the record folder. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_FLOORS=1 pnpm --filter @tatva/web exec playwright test --project=plan-floors
// Written for DS-015; not run in its session (the founder or a later session runs it).
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_FLOORS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-015';

async function at(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => {
      const svg = document.querySelector('svg[role="application"]') as SVGSVGElement;
      const m = svg.getScreenCTM()!;
      return { x: m.a * px! + m.c * py! + m.e, y: m.b * px! + m.d * py! + m.f };
    },
    [x, y],
  );
}

async function drag(page: Page, from: [number, number], to: [number, number]) {
  const a = await at(page, from[0], from[1]);
  const b = await at(page, to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

test.describe('Floors and stairs walk (DS-015)', () => {
  test.skip(!process.env.PLAN_FLOORS, 'set PLAN_FLOORS=1 (and PLAN_STUDIO_E2E=on) to run');

  test('ground floor, first floor, stair, opening, checks, ghost, keys, export, reload', async ({
    page,
  }) => {
    mkdirSync(SHOTS, { recursive: true });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.getByRole('button', { name: /Draw from scratch/ }).click();
    const svg = page.locator('svg[role="application"]');
    await expect(svg).toBeVisible();
    // 1. A ground floor box with the Room box tool.
    await page.keyboard.press('r');
    await drag(page, [0, 0], [8_000, 6_000]);
    await shot(page, '01-ground-floor');
    // 2. Add the first floor, copying the outer walls.
    await page.getByRole('button', { name: 'Add floor', exact: true }).click();
    await page.getByLabel('Start with').selectOption('outline');
    await page.getByRole('dialog').getByRole('button', { name: 'Add floor' }).click();
    await expect(page.getByRole('button', { name: 'First floor, 3.0 m' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await shot(page, '02-first-floor-copied');
    // 3. Back on the ground floor, a straight stair: press at the foot, drag up the sheet.
    await page.getByRole('button', { name: 'Ground floor, 0 m' }).click();
    await svg.focus();
    await page.keyboard.press('s');
    await drag(page, [1_500, 5_400], [1_500, 3_000]);
    await expect(page.getByText(/Each riser is/)).toBeVisible();
    await shot(page, '03-stair');
    // 4. The opening appears on the floor above.
    await page.keyboard.press('PageUp');
    await expect(page.getByText('DN')).toBeVisible();
    await shot(page, '04-opening-above');
    // 5. Change the riser count and see the checks.
    await page.keyboard.press('PageDown');
    await page.keyboard.press('v');
    await svg.focus();
    const foot = await at(page, 1_500, 4_000);
    await page.mouse.click(foot.x, foot.y);
    await page.getByLabel(/^Risers/).fill('15');
    await page.getByLabel(/^Risers/).press('Enter');
    await expect(page.getByText(/PL-STAIR-01/).first()).toBeVisible();
    await shot(page, '05-riser-check');
    // 6. Toggle the ghost of the floor below.
    await page.keyboard.press('PageUp');
    await expect(page.getByTestId('ghost-below')).toBeVisible();
    await page.getByLabel('Show floor below').uncheck();
    await expect(page.getByTestId('ghost-below')).toHaveCount(0);
    await page.getByLabel('Show floor below').check();
    await shot(page, '06-ghost');
    // 7. Switch floors with the keyboard.
    await svg.focus();
    await page.keyboard.press('PageDown');
    await expect(page.getByRole('button', { name: 'Ground floor, 0 m' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await page.keyboard.press('PageUp');
    // 8. Export the first floor's SVG.
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByText(/show the First floor only/)).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /SVG drawing/ }).click();
    expect((await download).suggestedFilename()).toMatch(/First-floor|First_floor|first-floor/i);
    await shot(page, '08-export');
    await page.keyboard.press('Escape');
    // 9. Reload from device storage: both floors and the stair come back.
    await page.waitForTimeout(1_000);
    await page.reload({ waitUntil: 'load' });
    await page.getByRole('button', { name: 'Open' }).first().click();
    await expect(page.getByRole('button', { name: 'First floor, 3.0 m' })).toBeVisible();
    await shot(page, '09-reloaded');
  });
});
