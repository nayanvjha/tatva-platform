import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// DS-019 walk (section 7) in a real browser at 1440 by 900 with PLAN_STUDIO=on:
//   1. a 3BHK on a rectangle with facing unknown, generator v2;
//   2. a 2BHK on an L-shaped corner plot with Vastu on and facing set;
//   3. a refused brief;
//   4. open a v2 layout in the editor and edit it (the status ladder moves to "user edited").
// It also times generator v2 for a 4BHK on a rectangle in the browser (DS-019 sub-task 17: the
// Web Worker decision, D-DS-164). Screenshots go to the record folder. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_GENERATOR_V2_WALK=1 pnpm --filter @tatva/web exec playwright test --project=plan-generator-v2
// Written for DS-019; not run in its session (the founder or a later session runs it).
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_GENERATOR_V2_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-019';
const ENGINE = 'Tatva layout engine (rule based, no AI)';

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

async function next(page: Page, times = 1) {
  for (let i = 0; i < times; i++)
    await page.getByRole('button', { name: 'Next', exact: true }).click();
}

async function openWizard(page: Page) {
  await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
  await page
    .getByRole('button', { name: /Generate/ })
    .first()
    .click();
}

test.describe('Generator v2 walk (DS-019)', () => {
  test.skip(
    !process.env.PLAN_GENERATOR_V2_WALK,
    'set PLAN_GENERATOR_V2_WALK=1 (and PLAN_STUDIO_E2E=on)',
  );

  test('1 and 4: a 3BHK on a rectangle, facing unknown; open a layout and edit it', async ({
    page,
  }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openWizard(page);
    await page.getByLabel(/width/).fill('36');
    await page.getByLabel(/depth/).fill('46');
    await next(page);
    await page.getByRole('button', { name: '3BHK' }).click();
    await next(page, 3);
    await page.getByRole('checkbox', { name: 'Try the new layout engine' }).check();
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await expect(page.getByText(ENGINE).first()).toBeVisible();
    await expect(page.getByText(/Score \d+ out of 100/).first()).toBeVisible();
    await page.getByText('How this is scored').first().click();
    await expect(page.getByText(/Tatva assumptions/).first()).toBeVisible();
    await shot(page, '1-3bhk-rectangle');
    await page.getByRole('button', { name: 'Open this layout' }).click();
    await expect(page.getByText(/AI generated/).first()).toBeVisible();
    // 4. Move a room side: the ladder moves to "user edited".
    await page.keyboard.press('v');
    const svg = page.locator('svg[role="application"]');
    const box = (await svg.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByText(/User edited/i).first()).toBeVisible();
    await shot(page, '4-v2-edited');
  });

  test('2: a 2BHK on an L-shaped corner plot with Vastu on and facing set', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openWizard(page);
    await page.getByRole('button', { name: 'Independent house' }).click();
    await page.getByLabel('The entrance side faces').selectOption('east');
    await page.getByRole('button', { name: /Set up plot shape, roads and rules/ }).click();
    await page.getByRole('button', { name: 'Corner positions' }).click();
    const corners = [
      ['0', '0'],
      ['15 m', '0'],
      ['15 m', '11 m'],
      ['9 m', '11 m'],
      ['9 m', '18 m'],
      ['0', '18 m'],
    ];
    while ((await page.getByLabel(/Corner \d+ across/).count()) < corners.length)
      await page.getByRole('button', { name: 'Add a corner' }).click();
    for (const [i, [x, y]] of corners.entries()) {
      await page.getByLabel(`Corner ${i + 1} across`).fill(x!);
      await page.getByLabel(`Corner ${i + 1} down`).fill(y!);
    }
    await next(page);
    await page.getByRole('checkbox', { name: /Edge 1:/ }).check();
    await page.getByRole('checkbox', { name: /Edge 6:/ }).check();
    await next(page, 2);
    await page.getByRole('radio', { name: /National guidance/ }).check();
    await page.getByLabel('Front setback').fill('3 m');
    await page.getByLabel('Side setback').fill('1 m');
    await next(page);
    await page.getByRole('button', { name: 'Use this plot' }).click();
    await next(page, 3);
    await page.getByRole('checkbox', { name: 'Show Vastu preferences' }).check();
    await next(page);
    await page.getByRole('checkbox', { name: 'Try the new layout engine' }).check();
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await expect(page.getByText(/Vastu preferences: \d of \d met/).first()).toBeVisible();
    await expect(page.getByText('A preference, not a building rule.').first()).toBeVisible();
    await shot(page, '2-l-corner-vastu');
  });

  test('3: a refused brief', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openWizard(page);
    await page.getByLabel(/width/).fill('20');
    await page.getByLabel(/depth/).fill('24');
    await next(page);
    await page.getByRole('button', { name: '4BHK' }).click();
    await next(page, 3);
    await page.getByRole('checkbox', { name: 'Try the new layout engine' }).check();
    await expect(page.getByText(/need at least about/)).toBeVisible();
    await shot(page, '3-refused');
  });

  test('browser time for a 4BHK on a rectangle (the Web Worker threshold is 300 ms)', async ({
    page,
  }) => {
    await openWizard(page);
    await page.getByLabel(/width/).fill('43');
    await page.getByLabel(/depth/).fill('59');
    await next(page);
    await page.getByRole('button', { name: '4BHK' }).click();
    await next(page, 3);
    await page.getByRole('checkbox', { name: 'Try the new layout engine' }).check();
    const t0 = Date.now();
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await expect(page.getByText(ENGINE).first()).toBeVisible();
    const ms = Date.now() - t0;
    test.info().annotations.push({ type: 'v2-4bhk-browser-ms', description: String(ms) });
  });
});
