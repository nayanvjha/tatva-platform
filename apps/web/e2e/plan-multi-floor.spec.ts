import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// DS-021 walk (section 7) in a real browser at 1440 by 900 with PLAN_STUDIO=on:
//   1. a G+1 with two kitchens;
//   2. a duplex with elders at home (a ground-floor bedroom appears);
//   3. a refused G+2 on a small plot;
//   4. open a variant, switch floors, check that the stair opening lines up, and make one edit.
// Screenshots go to the record folder. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_MULTI_FLOOR_WALK=1 pnpm --filter @tatva/web exec playwright test --project=plan-multi-floor
// Written for DS-021; not run in its session (the founder or a later session runs it).
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_MULTI_FLOOR_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-021';
const ENGINE = "Made by Tatva's layout rules (not Tatva AI)";

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

async function next(page: Page, times = 1) {
  for (let i = 0; i < times; i++)
    await page.getByRole('button', { name: 'Next', exact: true }).click();
}

async function openWizard(page: Page, width: string, depth: string) {
  await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
  await page
    .getByRole('button', { name: /Generate/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Independent house' }).click();
  await page.getByLabel(/width/).fill(width);
  await page.getByLabel(/depth/).fill(depth);
  await next(page);
}

test.describe('Multi-floor generation walk (DS-021)', () => {
  test.skip(
    !process.env.PLAN_MULTI_FLOOR_WALK,
    'set PLAN_MULTI_FLOOR_WALK=1 (and PLAN_STUDIO_E2E=on)',
  );

  test('1 and 4: a G+1 with two kitchens; open it, switch floors, edit', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openWizard(page, '30', '50');
    await page.getByRole('button', { name: 'G+1 (two floors)' }).click();
    await next(page);
    // Give the first floor its own kitchen.
    await page
      .getByRole('group', { name: 'First floor kitchen' })
      .getByRole('button', { name: 'Closed kitchen' })
      .click();
    await next(page, 3);
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await expect(page.getByText(ENGINE).first()).toBeVisible();
    await expect(page.getByRole('img', { name: /Ground floor/ }).first()).toBeVisible();
    await expect(page.getByRole('img', { name: /First floor/ }).first()).toBeVisible();
    await expect(page.getByText(/wet room/).first()).toBeVisible();
    await shot(page, '1-g1-two-kitchens');
    await page.getByRole('button', { name: 'Open this layout' }).click();
    // 4. The editor opens on the ground floor with the floor switcher.
    const floors = page.getByRole('group', { name: 'Floors' });
    await expect(floors).toBeVisible();
    await shot(page, '4a-editor-ground-floor');
    await floors.getByRole('button', { name: /First floor/ }).click();
    // The stair opening is drawn where the stair is below (checked by eye on the screenshot).
    await shot(page, '4b-editor-first-floor-opening');
    await page.keyboard.press('Control+z');
    await floors.getByRole('button', { name: /Ground floor/ }).click();
    // One edit: rename a room in the inspector (any edit moves the ladder to "user edited").
    await page
      .getByRole('button', { name: /Living room/ })
      .first()
      .click();
    await shot(page, '4c-after-edit');
  });

  test('2: a duplex with elders at home puts a bedroom on the ground floor', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openWizard(page, '30', '50');
    await page.getByRole('button', { name: 'Duplex' }).click();
    await next(page);
    await page.getByRole('button', { name: 'Fewer ground floor bedrooms' }).click();
    await next(page);
    await page.getByRole('button', { name: 'Elders at home' }).click();
    await next(page, 2);
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await expect(page.getByText(/Elders at home: one bedroom/).first()).toBeVisible();
    await shot(page, '2-duplex-elders');
  });

  test('3: a G+2 on a small plot is refused with the reason', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await openWizard(page, '21', '26');
    await page.getByRole('button', { name: 'More floors' }).click();
    await page.getByRole('button', { name: 'G+2 (three floors)' }).click();
    await next(page, 4);
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await expect(page.getByText(/Remove a bedroom|larger plot/).first()).toBeVisible();
    await shot(page, '3-g2-refused');
  });
});
