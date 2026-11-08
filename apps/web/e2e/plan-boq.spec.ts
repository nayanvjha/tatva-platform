import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// DS-056 walk in a real browser at 1440 by 900: a generated 3BHK, the Quantities tab's "By room"
// bill of quantities (disclaimer, a table per room, the unit radio group, "How", Get prices shown
// as unavailable), then the BOQ (CSV) download and the BOQ sheet print window from Export.
// Screenshots go to the record folder. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_BOQ_WALK=1 pnpm --filter @tatva/web exec playwright test --project=plan-boq
// Written for DS-056; not run in its session (the founder or a later session runs it).
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_BOQ_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-056';

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

async function next(page: Page, times = 1) {
  for (let i = 0; i < times; i++)
    await page.getByRole('button', { name: 'Next', exact: true }).click();
}

test.describe('Bill of quantities walk (DS-056)', () => {
  test.skip(!process.env.PLAN_BOQ_WALK, 'set PLAN_BOQ_WALK=1 (and PLAN_STUDIO_E2E=on)');

  test('generated 3BHK, By room, CSV download, print sheet', async ({ page, context }) => {
    mkdirSync(SHOTS, { recursive: true });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page
      .getByRole('button', { name: /Generate/ })
      .first()
      .click();
    await next(page);
    await page.getByRole('button', { name: '3BHK' }).click();
    await next(page, 3);
    await page.getByRole('button', { name: 'Generate layouts' }).click();
    await page.getByRole('button', { name: 'Open this layout' }).first().click();

    // 1. Quantities tab, By room.
    await page.getByRole('tab', { name: 'Quantities' }).click();
    await page.getByRole('button', { name: 'By room' }).click();
    const view = page.getByTestId('boq-view');
    await expect(view.getByRole('note')).toContainText('Quantities only, from the plan as drawn.');
    await expect(view.getByRole('table').first()).toBeVisible();
    await expect(view.getByText('Floor finish area').first()).toBeVisible();
    await expect(view.getByRole('button', { name: 'Get prices' })).toBeDisabled();
    await expect(view).not.toContainText('₹');
    await shot(page, '1-by-room');

    // 2. Feet, then the formula of the first line.
    await view.getByRole('radio', { name: 'Feet' }).check();
    await expect(view.getByText('sq ft').first()).toBeVisible();
    await view.getByRole('button', { name: /^How / }).first().click();
    await expect(view.getByText('Inside the wall faces').first()).toBeVisible();
    await shot(page, '2-feet-and-formula');

    // 3. Export: BOQ (CSV) downloads a file with the header row.
    await page.getByRole('button', { name: 'Export' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /BOQ \(CSV\)/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/-boq\.csv$/);
    await download.saveAs(`${SHOTS}/3-boq.csv`);

    // 4. Export: BOQ sheet (print) opens a print window with the title block.
    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      page.getByRole('button', { name: /BOQ sheet \(print\)/ }).click(),
    ]);
    await expect(popup.getByText(/Bill of quantities:/)).toBeVisible();
    await popup.screenshot({ path: `${SHOTS}/4-print-sheet.png`, fullPage: true });
  });
});
