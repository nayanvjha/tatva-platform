import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { useWorkspaceStub } from './ai-workspace-helpers';

/**
 * G-04: the editorial website on the stub (its flags have `site_editorial` on, Ideas and products
 * on, AI Redesign not set up, Plan Studio and web sign-in off unless the run turns them on).
 * Every header, menu and footer link answers 200 at 375, 768 and 1280 px; nothing links to a
 * switched-off feature; pricing shows the honest state with the limit from the API and no price;
 * axe finds no serious violations on /, /pricing and /product; and with web sign-in on
 * (AI_WORKSPACE_E2E=on) the onboarding happy path walks consent, name, role and area.
 * Screenshots go to G04_SHOTS.
 */
const PUBLIC = 'http://localhost:3000';
const SHOTS = process.env.G04_SHOTS;
const WIDTHS = [375, 768, 1280] as const;
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function noSideScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
}

test.describe('editorial website (G-04)', () => {
  test.skip(({ isMobile }) => isMobile, 'widths are set per test');
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/events', (r) => r.fulfill({ status: 202, body: '' }));
  });

  for (const width of WIDTHS) {
    test(`every link on the editorial pages resolves at ${width} px`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 900 });
      const seen = new Set<string>();
      for (const path of [
        '/',
        '/product',
        '/studio',
        '/ai',
        '/pricing',
        '/search?q=pooja',
        '/professionals',
      ]) {
        await page.goto(`${PUBLIC}${path}`);
        await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
        await noSideScroll(page);
        const name = path === '/' ? 'home' : path.slice(1).replace(/[?=]/g, '-');
        if (['/', '/product', '/studio', '/ai', '/pricing'].includes(path))
          await shot(page, `${name}-${width}`);
        const hrefs = await page.$$eval('header a, main a, footer a', (as) =>
          as.map((a) => a.getAttribute('href') ?? ''),
        );
        for (const h of hrefs)
          if (h.startsWith('/') && !h.startsWith('/#')) seen.add(h.split('#')[0]!);
      }
      for (const h of seen) {
        const res = await request.get(`${PUBLIC}${h}`, { maxRedirects: 0 });
        expect([200, 307, 308], `${h} answered ${res.status()}`).toContain(res.status());
      }
      // Off or not built: never linked.
      // G-07: /collections is live on the stub now; /canvas and /inspiration are not built.
      for (const off of ['/canvas', '/studio/ai/workspace', '/inspiration'])
        expect([...seen]).not.toContain(off);
    });
  }

  test('home: headline, start designing, choices, trust lines and JSON-LD; no empty sections', async ({
    page,
  }) => {
    await page.goto(`${PUBLIC}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'What would you like to design today?',
    );
    await expect(page.getByTestId('home-choices')).toBeVisible();
    await expect(page.getByText('may be processed outside India')).toBeVisible();
    // No real scene, demo, capture or three professionals on the stub: those sections are absent.
    await expect(page.getByTestId('site-scene')).toHaveCount(0);
    await expect(page.getByTestId('site-compare')).toHaveCount(0);
    await expect(page.locator('[data-section="tour"]')).toHaveCount(0);
    await expect(page.getByTestId('home-professionals')).toHaveCount(0);
    const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
    expect(ld).toContain('"SearchAction"');
    expect(ld).not.toMatch(/AggregateRating|Review|Offer/);
  });

  test('phone: the sticky Start designing bar shows after the hero scrolls away', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await page.goto(`${PUBLIC}/`);
    await expect(page.getByTestId('sticky-start')).toHaveCount(0);
    // Past the hero and the choices (the trust lines and footer are in view).
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByTestId('sticky-start')).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 700 });
    await expect(page.getByTestId('sticky-start')).toBeHidden();
  });

  test('pricing: free while testing, the limit from the API, no price or checkout', async ({
    page,
  }) => {
    await page.goto(`${PUBLIC}/pricing`);
    await expect(page.getByTestId('pricing-free')).toHaveText('Tatva is free while we test it.');
    await expect(page.getByTestId('pricing-limit')).toHaveText(
      'Tatva AI designs have a limit: 5 every 7 days for each member.',
    );
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/₹|\bRs\.?\s?\d|INR|checkout|secured by/i);
    await expect(page.locator('main s, main del')).toHaveCount(0);
  });

  test('product and studio say Not set up yet where nothing is built', async ({ page }) => {
    await page.goto(`${PUBLIC}/product`);
    await expect(page.locator('[data-step="animate"]')).toContainText('Not set up yet');
    await expect(page.locator('[data-step="discover"]')).toContainText('Ready');
    await page.goto(`${PUBLIC}/studio`);
    await expect(
      page.getByText("AI designs aren't switched on for this test version yet."),
    ).toBeVisible();
    await expect(page.getByTestId('studio-demo-not-set-up')).toBeVisible();
    await page.goto(`${PUBLIC}/ai`);
    await expect(page.getByTestId('outside-india')).toBeVisible();
    await expect(page.locator('[data-flag="ai_redesign"]')).toContainText('Not set up yet');
  });

  test('search: noindex, follow header when indexing is on is a unit test; here the empty state', async ({
    page,
  }) => {
    await page.goto(`${PUBLIC}/search?q=zzzz`);
    await expect(page.getByTestId('search-empty')).toHaveText('No results for "zzzz"');
    await expect(page.getByRole('link', { name: 'Pooja room' })).toBeVisible();
  });

  for (const path of ['/', '/pricing', '/product'])
    test(`axe: no serious violations on ${path}`, async ({ page }) => {
      await page.goto(`${PUBLIC}${path}`);
      await page.addScriptTag({ path: AXE });
      const violations = await page.evaluate(async () => {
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
          .filter((v) => v.impact === 'serious' || v.impact === 'critical')
          .map((v) => v.id);
      });
      expect(violations).toEqual([]);
    });

  test('welcome: consent, name, role and area on the stub, then home', async ({ page }) => {
    test.skip(process.env.AI_WORKSPACE_E2E !== 'on', 'needs WEB_MEMBER_SIGNIN on the test server');
    await useWorkspaceStub(page, 'welcome');
    await page.goto(`${PUBLIC}/welcome`);
    await expect(page.getByTestId('welcome')).toHaveAttribute('data-step', 'consent');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await shot(page, `welcome-${width}`);
    }
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Agree and continue' }).click();
    await expect(page.getByTestId('welcome')).toHaveAttribute('data-step', 'name');
    await page.getByLabel('Your name').fill('Asha Verma');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('welcome')).toHaveAttribute('data-step', 'role');
    await page.getByLabel('I am planning my home').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('welcome')).toHaveAttribute('data-step', 'area');
    await page.getByLabel('Area').selectOption({ label: 'Sector 56' });
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.waitForURL(`${PUBLIC}/`);
  });
});
