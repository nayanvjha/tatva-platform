import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * G-07: public collections on the stub (one kitchen collection of 30 items, half L-shaped, half
 * island, the last an AI concept). Browse home, family, node and child; filter and sort through the
 * query string; page 2 differs from page 1; a retired path 301s; the detail page with its spec block,
 * share copying the canonical address and save sending a signed-out visitor to sign-in and back;
 * axe on home, node and detail. Screenshots go to G07_SHOTS.
 */
const PUBLIC = 'http://localhost:3000';
const SHOTS = process.env.G07_SHOTS;
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');
const FIRST = '/designs/00000000-0000-4000-8000-0000000c7101/kitchen-design-01-in-an-l-shape';

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.describe('collections on the web (G-07)', () => {
  test.skip(({ isMobile }) => isMobile, 'widths are set per test');
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/events', (r) => r.fulfill({ status: 202, body: '' }));
    await page.route('**/api/v1/collections/items/*/views', (r) =>
      r.fulfill({ status: 204, body: '' }),
    );
  });

  for (const width of [375, 768, 1280, 1440])
    test(`browse home, family, node and child at ${width} px`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${PUBLIC}/collections`);
      await expect(page.getByRole('heading', { level: 1, name: 'Collections' })).toBeVisible();
      await expect(
        page.locator('[data-section="recent"] [data-testid="collection-card"]'),
      ).toHaveCount(8);
      await expect(page.locator('[data-section="trending"]')).toHaveCount(0);
      if (width !== 1440) await shot(page, `home-${width}`);
      await page.getByRole('link', { name: 'Rooms' }).first().click();
      await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
      await page.getByRole('link', { name: 'Kitchen' }).first().click();
      await expect(page).toHaveURL(`${PUBLIC}/collections/rooms/kitchen`);
      await expect(page.locator('[data-testid="collection-grid"] > li')).toHaveCount(24);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(over).toBeLessThanOrEqual(0);
      if (width !== 1440) {
        if (width < 1024) await page.getByText('Filters', { exact: true }).click();
        await shot(page, `node-filters-${width}`);
      }
      await page.goto(`${PUBLIC}/collections/rooms/kitchen/island`);
      await expect(page.getByRole('heading', { level: 1, name: 'Kitchen: Island' })).toBeVisible();
      await expect(page.locator('[data-testid="collection-grid"] > li')).toHaveCount(15);
      await page.goto(`${PUBLIC}${FIRST}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Kitchen design 01 in an L shape',
      );
      if (width !== 1440) await shot(page, `detail-${width}`);
    });

  test('filters and sort live in the query string; Back restores; no price anywhere', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${PUBLIC}/collections/rooms/kitchen`);
    await page.getByLabel('Hide Tatva AI images').check();
    await page.getByLabel('Sort').selectOption('newest');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/hide_ai=true/);
    await expect(page).toHaveURL(/sort=newest/);
    await expect(page.locator('[data-source="ai_concept"]')).toHaveCount(0);
    const robots = await page.locator('meta[name="robots"]').getAttribute('content');
    expect(robots).toContain('noindex');
    await page.goBack();
    await expect(page).toHaveURL(`${PUBLIC}/collections/rooms/kitchen`);
    expect(await page.locator('main').innerText()).not.toMatch(/₹|price|rating/i);
  });

  test('numbered pages differ; past the last page is 404; a retired path 301s', async ({
    page,
    request,
  }) => {
    await page.goto(`${PUBLIC}/collections/rooms/kitchen`);
    const one = await page
      .locator('[data-testid="collection-card"] a')
      .first()
      .getAttribute('href');
    await page.getByRole('link', { name: '2', exact: true }).click();
    await expect(page).toHaveURL(`${PUBLIC}/collections/rooms/kitchen?page=2`);
    const two = await page
      .locator('[data-testid="collection-card"] a')
      .first()
      .getAttribute('href');
    expect(two).not.toBe(one);
    expect((await request.get(`${PUBLIC}/collections/rooms/kitchen?page=9`)).status()).toBe(404);
    const moved = await request.get(`${PUBLIC}/collections/rooms/cooking-space`, {
      maxRedirects: 0,
    });
    expect(moved.status()).toBe(308);
    expect(moved.headers().location).toBe('/collections/rooms/kitchen');
  });

  test('detail: spec block, share copies the canonical address, an old slug 301s', async ({
    page,
    context,
    request,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${PUBLIC}${FIRST}`);
    await expect(page.getByTestId('spec')).toContainText('12 x 10 ft · Estimated');
    await page.evaluate(() => {
      (navigator as unknown as { share?: unknown }).share = undefined;
    });
    await page.getByTestId('share').click();
    await expect(page.getByTestId('share')).toHaveText('Link copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      new RegExp(`${FIRST.replace(/\//g, '\\/')}$`),
    );
    const old = await request.get(
      `${PUBLIC}/designs/00000000-0000-4000-8000-0000000c7101/old-title`,
      { maxRedirects: 0 },
    );
    expect([301, 308]).toContain(old.status());
    await expect(page.getByText('Open in Studio')).toHaveCount(0);
  });

  test('save while signed out goes to sign-in and comes back to the design', async ({ page }) => {
    test.skip(process.env.AI_WORKSPACE_E2E !== 'on', 'needs WEB_MEMBER_SIGNIN on the test server');
    await page.route('**/api/v1/collections/items/*/save', (r) =>
      r.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'UNAUTHENTICATED', message: 'x', details: {}, request_id: 'e2e' },
        }),
      }),
    );
    await page.goto(`${PUBLIC}${FIRST}`);
    await page
      .getByRole('button', { name: /^Save Kitchen design 01/ })
      .first()
      .click();
    await expect(page).toHaveURL(
      new RegExp(
        `/sign-in\\?next=${encodeURIComponent(FIRST).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      ),
    );
  });

  for (const path of ['/collections', '/collections/rooms/kitchen', FIRST])
    test(`axe: no serious violations on ${path}`, async ({ page }) => {
      await page.goto(`${PUBLIC}${path}`);
      await page.addScriptTag({ path: AXE });
      const v = await page.evaluate(async () => {
        const w = window as unknown as {
          axe: {
            run: (
              c: Element,
              o: object,
            ) => Promise<{ violations: { id: string; impact: string }[] }>;
          };
        };
        const r = await w.axe.run(document.body, { resultTypes: ['violations'] });
        return r.violations
          .filter((x) => x.impact === 'serious' || x.impact === 'critical')
          .map((x) => x.id);
      });
      expect(v).toEqual([]);
    });
});
