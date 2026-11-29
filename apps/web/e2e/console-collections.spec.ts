import { mkdirSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

/**
 * G-06: the console Collections pages render for Operations from the stub (drafts only), with no
 * sideways scroll at 768 and 1280 px; the state at 375 px is recorded too (the console is not
 * designed for phones). Screenshots go to G06_SHOTS.
 */
const ADMIN = 'http://admin.localhost:3000';
const SHOTS = process.env.G06_SHOTS;
const PAGES = [
  ['/collections', 'Collections'],
  ['/collections/00000000-0000-4000-8000-00000000c0c1', 'Pooja corners for small flats'],
  ['/collections/taxonomy', 'Taxonomy'],
  ['/collections/ingestion', 'Ingestion'],
  ['/collections/tagging', 'Tagging'],
  ['/collections/expiry', 'Expiry'],
] as const;

test.describe('console Collections (G-06)', () => {
  test.skip(({ isMobile }) => isMobile, 'widths are set per test');
  for (const width of [375, 768, 1280])
    test(`pages render at ${width} px`, async ({ page, context }) => {
      test.setTimeout(120_000);
      await signInStaff(context, 'ops');
      await page.setViewportSize({ width, height: 900 });
      for (const [path, title] of PAGES) {
        await page.goto(`${ADMIN}${path}`);
        await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
        if (width >= 768) {
          const over = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(over, path).toBeLessThanOrEqual(0);
        }
        if (SHOTS) {
          mkdirSync(SHOTS, { recursive: true });
          const name =
            path === '/collections'
              ? 'list'
              : path.split('/').pop()!.startsWith('0000')
                ? 'builder'
                : path.split('/').pop()!;
          await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
        }
      }
      await page.goto(`${ADMIN}/collections/tagging`);
      await expect(page.getByText('Suggestions not set up yet.')).toBeVisible();
      await page.goto(`${ADMIN}/collections/ingestion`);
      await expect(page.getByTestId('provider-state')).toContainText(
        'No licensed provider is on file.',
      );
    });
});
