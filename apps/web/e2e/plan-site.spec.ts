import { mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';

// DS-018 walk (section 7) in a real browser at 1440 by 900 with PLAN_STUDIO=on:
//   1. a rectangular plot with one road and your own setbacks;
//   2. an L-shaped corner plot with two roads (no city rule set exists: SD-03 is open, so the
//      national guidance option is used and the city option is shown as unavailable);
//   3. a brief refused against the buildable area;
//   4. generation into a rectangular buildable area;
//   5. a wall over the setback line showing PL-SITE-01 in Checks.
// Screenshots go to the record folder. Not part of the default run:
//   PLAN_STUDIO_E2E=on PLAN_SITE=1 pnpm --filter @tatva/web exec playwright test --project=plan-site
// Written for DS-018; not run in its session (the founder or a later session runs it).
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_SITE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-018';
const NOTE = 'Screening only: confirm with your local authority.';

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });

async function next(page: Page) {
  await page.getByRole('button', { name: 'Next', exact: true }).click();
}

test.describe('Plot and site walk (DS-018)', () => {
  test.skip(!process.env.PLAN_SITE, 'set PLAN_SITE=1 (and PLAN_STUDIO_E2E=on) to run');

  test('1 and 5: rectangle, one road, your numbers; a wall over the setback line', async ({
    page,
  }) => {
    mkdirSync(SHOTS, { recursive: true });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.getByRole('button', { name: /Draw from scratch/ }).click();
    await page
      .getByRole('button', { name: /Set up the plot shape, roads and rules first/ })
      .click();
    await page.getByLabel('Plot width (along the road side)').fill('9 m');
    await page.getByLabel('Plot depth').fill('12 m');
    await next(page);
    await page.getByRole('checkbox', { name: /Edge 1:/ }).check();
    await page.getByLabel('Road width').fill('9 m');
    await next(page);
    await expect(page.getByRole('radio', { name: /I don.t know/ })).toBeChecked();
    await next(page);
    await page.getByRole('radio', { name: /type my own setbacks/ }).check();
    await page.getByLabel('Front setback').fill('3 m');
    await page.getByLabel('Rear setback').fill('1.5 m');
    await page.getByLabel('Side setback').fill('1 m');
    await next(page);
    await expect(page.getByText(NOTE).first()).toBeVisible();
    await shot(page, '1-rectangle-result');
    await page.getByRole('button', { name: 'Use this plot' }).click();
    // 5. A room box from the plot corner crosses the front setback.
    await page.keyboard.press('r');
    const svg = page.locator('svg[role="application"]');
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.5, { steps: 8 });
    await page.mouse.up();
    await page.getByRole('tab', { name: /Checks/ }).click();
    await expect(page.getByText(/past the setback line|outside the plot/).first()).toBeVisible();
    await shot(page, '5-pl-site-01');
  });

  test('2: L-shaped corner plot with two roads, national guidance', async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page.getByRole('button', { name: /Draw from scratch/ }).click();
    await page
      .getByRole('button', { name: /Set up the plot shape, roads and rules first/ })
      .click();
    await page.getByRole('button', { name: 'Corner positions' }).click();
    const corners = [
      ['0', '0'],
      ['12 m', '0'],
      ['12 m', '6 m'],
      ['6 m', '6 m'],
      ['6 m', '12 m'],
      ['0', '12 m'],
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
    await next(page);
    await next(page);
    // BF-197: Gurugram is the first city with checked rules (SD-03 option A).
    await page.getByRole('radio', { name: /Haryana Building Code 2017 \(Gurugram\)/ }).check();
    await expect(page.getByText(/sector's zoning plan has the final word/)).toBeVisible();
    await expect(page.getByLabel('Front setback')).toHaveCount(0);
    await page.getByRole('radio', { name: /National guidance/ }).check();
    await page.getByLabel('Front setback').fill('2 m');
    await page.getByLabel('Side setback').fill('1 m');
    await next(page);
    await expect(page.getByText(/Model Building Bye-Laws 2016/).first()).toBeVisible();
    await shot(page, '2-l-corner-result');
  });

  test('3 and 4: a brief refused against the buildable area, then generated inside it', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    mkdirSync(SHOTS, { recursive: true });
    await page.goto(`${BASE}/studio/plan`, { waitUntil: 'load' });
    await page
      .getByRole('button', { name: /Generate/ })
      .first()
      .click();
    // BF-196 item 5: the brief now opens on "Describe your home" (DS-044); Next goes to Home.
    await expect(page.getByRole('heading', { name: 'Describe your home' })).toBeVisible();
    await next(page);
    await page.getByRole('button', { name: 'Independent house', exact: true }).click();
    await page.getByRole('button', { name: /Set up plot shape, roads and rules/ }).click();
    await page.getByLabel('Plot width (along the road side)').fill('9 m');
    await page.getByLabel('Plot depth').fill('9 m');
    await next(page);
    await page.getByRole('checkbox', { name: /Edge 1:/ }).check();
    await next(page);
    await next(page);
    await page.getByRole('radio', { name: /type my own setbacks/ }).check();
    await page.getByLabel('Front setback').fill('3 m');
    await page.getByLabel('Rear setback').fill('2 m');
    await page.getByLabel('Side setback').fill('1.5 m');
    await next(page);
    await page.getByRole('button', { name: 'Use this plot' }).click();
    // The Home step now says at once that the rooms do not fit the buildable area.
    await expect(page.getByText(/this plot allows about/)).toBeVisible();
    await shot(page, '3-brief-refused');
    // 4. A larger plot: generation fits inside the buildable rectangle.
    await page.getByRole('button', { name: /Edit plot shape, roads and rules/ }).click();
    await page.getByLabel('Plot width (along the road side)').fill('12 m');
    await page.getByLabel('Plot depth').fill('18 m');
    for (let i = 0; i < 4; i++) await next(page);
    await page.getByRole('button', { name: 'Use this plot' }).click();
    await expect(page.getByText(/Sizes pre-filled from the buildable area/)).toBeVisible();
    await expect(page.getByText(/this plot allows about/)).toHaveCount(0);
    // Home, then Floors, Rooms, People and Preferences to Review.
    for (let i = 0; i < 5; i++) await next(page);
    await page.getByRole('button', { name: /^Generate (3 )?layouts$/ }).click();
    await expect(page.getByRole('button', { name: 'Open this layout' }).first()).toBeEnabled({
      timeout: 30_000,
    });
    await shot(page, '4-generated-in-envelope');
  });
});
