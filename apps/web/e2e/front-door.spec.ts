import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

/**
 * G-03 tasks 4 to 6 and 10: the public front door. Every header, menu, footer and home link answers
 * 200 at 375, 768 and 1280 px; nothing links to a switched-off feature (the stub's flags have
 * catalogue and Ideas on, AI Redesign not set up, the Plan Studio and web sign-in off on this test
 * server); a failing page shows the error boundary with Try again. Screenshots go to G03_SHOTS.
 */
const PUBLIC = 'http://localhost:3000';
const SHOTS = process.env.G03_SHOTS;
const WIDTHS = [375, 768, 1280] as const;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.describe('public navigation (G-03)', () => {
  test.skip(({ isMobile }) => isMobile, 'widths are set per test');

  for (const width of WIDTHS) {
    test(`every link resolves at ${width} px`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${PUBLIC}/`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'What would you like to design today?',
      );
      await shot(page, `home-${width}`);
      if (width < 768) {
        await page.getByTestId('site-menu-button').click();
        await expect(page.getByTestId('site-menu')).toBeVisible();
        await shot(page, `menu-open-${width}`);
        await page.keyboard.press('Escape');
      }
      const hrefs = await page.$$eval(
        '[data-testid="site-nav"] a, [data-testid="site-footer"] a, [data-testid="home-choices"] a, header a',
        (as) => [...new Set(as.map((a) => a.getAttribute('href') ?? ''))],
      );
      const internal = hrefs.filter((h) => h.startsWith('/'));
      expect(internal.length).toBeGreaterThan(3);
      for (const href of internal) {
        const res = await request.get(`${PUBLIC}${href.split('#')[0]}`);
        expect({ href, status: res.status() }).toEqual({ href, status: 200 });
      }
      // Switched off on this server: the Plan Studio, web sign-in and AI Redesign.
      expect(hrefs).not.toContain('/studio/plan');
      expect(hrefs).not.toContain('/sign-in');
      expect(hrefs).not.toContain('/studio/ai/workspace');
      // On through the stub's flags.
      expect(hrefs).toContain('/ideas');
      expect(hrefs).toContain('/products');
    });
  }

  test('the member shell does not exist while its switch is off', async ({ request }) => {
    for (const p of ['/home', '/projects', '/library', '/notifications', '/account']) {
      const res = await request.get(`${PUBLIC}${p}`, { maxRedirects: 0 });
      expect({ p, status: res.status() }).toEqual({ p, status: 404 });
    }
  });

  test('a failing page shows the error boundary with Try again', async ({ page }) => {
    // The stub answers this cursor with a server error, which the page throws.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${PUBLIC}/professionals?cursor=e2e-fail`);
    await expect(page.getByTestId('error-state')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(page.getByText('Something went wrong on our side.')).toBeVisible();
    // The header stays, so the person is never at a dead end.
    await expect(page.getByTestId('site-nav')).toBeVisible();
    await shot(page, 'error-1280');
  });
});
