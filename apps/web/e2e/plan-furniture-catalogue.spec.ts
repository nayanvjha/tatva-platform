import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// BF-092 walk in a real browser at 1440 px: open a test plan, select a room, "Add furniture",
// see "Generic pieces" then "Real products" (the catalogue read is stubbed in the browser with one
// verified bed; no price), add a generic piece and the verified product to one room, check the
// badges and the pieces' names in 2D, open 3D, read the quantities, and run axe-core on the
// picker (serious and critical fail). Screenshots go to the record folder.
const BASE = 'http://localhost:3000';
const SHOTS =
  process.env.PLAN_FURNITURE_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-092';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

const VARIANT = '3b0d8c6e-6f4f-4d6b-9d55-1d6e2b9f0a11';
const PRODUCTS = {
  data: [
    {
      id: '9a7f0c1e-2b3d-4e5f-8a9b-0c1d2e3f4a5b',
      maker: 'Example Maker',
      maker_slug: 'example-maker',
      name: 'Low bed',
      slug: 'low-bed',
      category: 'bed',
      styles: [],
      demo: false,
      variants: [
        {
          id: VARIANT,
          code: 's',
          label: 'Single',
          width_mm: 950,
          depth_mm: 1_950,
          height_mm: 400,
          front_access: 'none',
          size_provenance: 'manufacturer_confirmed',
          legacy_library_id: null,
          finishes: [],
        },
      ],
    },
  ],
  page: 1,
  total: 1,
};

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

test.describe('Catalogue products next to generic pieces (BF-092)', () => {
  test('a generic piece and a verified product in one room: 2D, 3D, quantities, axe', async ({
    page,
  }) => {
    // BF-196 item 7: it walks 2D, 3D, quantities and axe, so it gets the room other 3D specs have.
    test.setTimeout(120_000);
    mkdirSync(SHOTS, { recursive: true });
    const shot = (name: string) => page.screenshot({ path: `${SHOTS}/1440-${name}.png` });
    await page.route('**/api/v1/catalogue/products**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(PRODUCTS),
      }),
    );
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
    await expect(picker).toBeVisible();
    await expect(
      picker.getByRole('heading', { name: 'Generic pieces', exact: true }),
    ).toBeVisible();
    await expect(picker.getByRole('heading', { name: 'Real products', exact: true })).toBeVisible();
    const product = picker.getByTestId(`real-product-${VARIANT}`);
    await expect(product).toContainText('Example Maker Low bed, ');
    await expect(product).toContainText('Size confirmed by the maker');
    await expect(product).toContainText('Verified product');
    await expect(picker).not.toContainText(/₹|\bRs\b|INR|price/i);
    const box = await product.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await serious(page, '[data-testid="furniture-picker"]');
    await shot('1-picker');

    // A generic side table and the verified bed in the same room.
    await picker.getByTestId('furniture-item-side_table').click();
    await expect(picker.getByRole('status')).toHaveText('Added Side table.');
    await product.click();
    await expect(picker.getByRole('status')).toHaveText('Added Example Maker Low bed.');
    const pieces = page.locator('polygon[data-kind="furniture"]');
    await expect(pieces).toHaveCount(2);
    await expect(pieces.nth(0)).toHaveAttribute('aria-label', /^Side table, generic, /);
    await expect(pieces.nth(1)).toHaveAttribute(
      'aria-label',
      /^Example Maker Low bed, verified product, /,
    );
    await shot('2-two-kinds');
    await picker.getByRole('button', { name: 'Close' }).click();

    // 3D from the same plan.
    await page.getByRole('button', { name: '3D', exact: true }).click();
    await expect(page.getByTestId('view3d')).toBeVisible();
    await shot('3-3d');
    await page.getByRole('button', { name: '2D', exact: true }).click();

    // Quantities: one line per piece, named by kind, no price.
    await page.getByRole('tab', { name: 'Quantities' }).click();
    // The panel's caption sits over the switch at this width; the keyboard path is the same control.
    await page.getByRole('button', { name: 'By room' }).press('Enter');
    const boq = page.getByTestId('boq-view');
    await expect(boq).toContainText('Side table (Generic)');
    await expect(boq).toContainText('Example Maker Low bed (Verified product)');
    await expect(boq).not.toContainText(/₹|\bRs\b|INR/);
    await shot('4-quantities');
  });
});

// BF-196 items 1 and 2 at 1440 and 390 px on the 50-room test plan (many findings): the Checks list
// ends above the Vastu section (they used to draw over each other), and a product row in the picker
// is a rounded card, not an oval, with a long name kept to two lines. Screenshots to BF-196.
const REPAIRS =
  process.env.PLAN_REPAIRS_OUT ??
  '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-TRANSFORMATION/records/BF-196';
const LONG_NAME = 'Extra long storage bed with hydraulic lift and two side drawers in walnut';

test.describe('Screen repairs (BF-196)', () => {
  for (const width of [1440, 390]) {
    test(`checks above Vastu, product rows as cards at ${width} px`, async ({ page }) => {
      test.setTimeout(120_000);
      mkdirSync(REPAIRS, { recursive: true });
      const tag = process.env.PLAN_REPAIRS_TAG ?? 'after';
      await page.setViewportSize({ width, height: width > 800 ? 900 : 844 });
      const long = structuredClone(PRODUCTS);
      long.data[0]!.name = LONG_NAME;
      await page.route('**/api/v1/catalogue/products**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(long) }),
      );
      await page.goto(`${BASE}/studio/plan?fixture=grid-50`, { waitUntil: 'load' });
      const canvas = page.locator('svg[role="application"]');
      await expect(canvas).toBeVisible();

      // Item 1: the Checks tab, with the Vastu section after the list.
      if (width < 1024)
        await page.getByRole('button', { name: 'Assistant and checks panel' }).click();
      await page.getByRole('tab', { name: /^Checks/ }).click();
      const vastu = page.getByTestId('vastu-section');
      await expect(vastu).toBeVisible();
      const checks = page
        .locator('[role="tabpanel"]')
        .locator('div', { has: page.getByRole('heading', { name: 'Checks', exact: true }) })
        .last();
      const lastFinding = checks.locator('li').last();
      await lastFinding.scrollIntoViewIfNeeded();
      const listBottom = await lastFinding.evaluate((el) => el.getBoundingClientRect().bottom);
      const vastuTop = await vastu.evaluate((el) => el.getBoundingClientRect().top);
      // The picture shows where the list meets the Vastu section.
      await vastu.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: `${REPAIRS}/${tag}-1-checks-${width}.png` });
      expect.soft(listBottom).toBeLessThanOrEqual(vastuTop);

      // Item 2: a product row with a long name.
      if (width < 1024)
        await page.getByRole('button', { name: 'Assistant and checks panel' }).click();
      await canvas.focus();
      await page.keyboard.press('j');
      await page.keyboard.press('Enter');
      const add = page.getByTestId('add-furniture');
      if (!(await add.isVisible()))
        await page.getByRole('button', { name: 'Inspector panel' }).click();
      await add.scrollIntoViewIfNeeded();
      await add.click();
      const picker = page.getByTestId('furniture-picker');
      await expect(picker).toBeVisible();
      const product = picker.getByTestId(`real-product-${VARIANT}`);
      await product.scrollIntoViewIfNeeded();
      await expect(product).toHaveAccessibleName(new RegExp(`^Example Maker ${LONG_NAME}, `));
      await page.screenshot({ path: `${REPAIRS}/${tag}-2-product-${width}.png` });
      const shape = await product.evaluate((el) => {
        const cs = getComputedStyle(el);
        const label = el.firstElementChild as HTMLElement;
        const lh = parseFloat(getComputedStyle(label).lineHeight);
        return {
          radius: parseFloat(cs.borderTopLeftRadius),
          height: el.getBoundingClientRect().height,
          labelLines: Math.round(label.getBoundingClientRect().height / lh),
        };
      });
      // A card corner, far from half the row's height (an oval).
      expect(shape.radius).toBeLessThan(shape.height / 4);
      expect(shape.labelLines).toBeLessThanOrEqual(2);
    });
  }
});
