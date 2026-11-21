import { expect, test, type Page } from '@playwright/test';

// EC-021 (D-EC-2102): the guest pages of the home design ecosystem in a browser, against the stub
// API's staging-like answers (catalogue on and empty, prices not shown). Before this spec no
// Playwright test opened a products, shared-link or sign-in page. Spec 12.3.4 (empty is not an
// error), 12.3.5 (no checkout), 12.11.2 (same words for any link) and 12.13.4 (copy lint).
const PUBLIC = 'http://localhost:3000';

/** Spec 12.13.4: words no screen may use (the ladder words are checked in approval-words.test). */
const BANNED = [/\u2014/, /vastu compliant/i, /100\s?%/, /guaranteed/i];
/** Spec 12.3.5 and D-EC-12: enquiries only, no checkout, cart, payment or price. */
const NO_SHOP = [/add to cart/i, /checkout/i, /buy now/i, /\bpay now\b/i, /₹/];

async function mainText(page: Page): Promise<string> {
  return (await page.locator('body').innerText()).replace(/\s+/g, ' ');
}

function expectClean(text: string) {
  for (const re of [...BANNED, ...NO_SHOP]) expect(text, String(re)).not.toMatch(re);
}

test.describe('home design ecosystem guest pages (EC-021)', () => {
  test('products home: empty catalogue shows the empty state and the categories, no shop words', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    const res = await page.goto(`${PUBLIC}/products`);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Products' })).toBeVisible();
    await expect(page.getByText('No products are listed yet.', { exact: false })).toBeVisible();
    await expect(page.getByText('Search by photo is not set up yet.')).toBeVisible();
    await expect(page.getByRole('link', { name: /Beds/ }).first()).toBeVisible();
    const text = await mainText(page);
    expect(text).not.toContain('couldn’t load products');
    expectClean(text);
    expect(errors).toEqual([]);
  });

  test('a category with nothing listed shows its empty state, not an error', async ({ page }) => {
    const res = await page.goto(`${PUBLIC}/products/bed`);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: 'Beds' })).toBeVisible();
    await expect(page.getByText('Nothing listed here yet.', { exact: false })).toBeVisible();
    expectClean(await mainText(page));
  });

  test('search with no match says so and keeps the filters; bad filter values do not break it', async ({
    page,
  }) => {
    const res = await page.goto(
      `${PUBLIC}/products/search?q=walnut+bed&min_width_mm=abc&sort=bogus`,
    );
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1, name: '“walnut bed”' })).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search products' })).toHaveValue(
      'walnut bed',
    );
    await expect(page.getByText('No products match these filters yet.')).toBeVisible();
    const text = await mainText(page);
    expect(text).not.toContain('couldn’t load products');
    expectClean(text);
  });

  test('an unknown category, product or supplier answers 404 with words that fit any page', async ({
    page,
  }) => {
    for (const path of [
      '/products/not-a-category',
      '/products/item/00000000-0000-4000-8000-000000000000',
      '/products/item/not-a-uuid',
      '/suppliers/no-such-supplier',
    ]) {
      const res = await page.goto(`${PUBLIC}${path}`);
      expect(res?.status(), path).toBe(404);
      await expect(page.getByRole('heading', { name: 'This page is not available' })).toBeVisible();
      // EC-021 bug fix: the words used to say "the profile", which reads wrong on a product.
      expect(await mainText(page)).not.toMatch(/profile/i);
    }
  });

  test('a shared room link says the same words whether it never existed or is malformed', async ({
    page,
  }) => {
    // The API answers 404 NOT_FOUND for every cause (checked on staging 21 Nov 2026).
    await page.route('**/api/v1/rooms/shared/**', (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' },
        }),
      }),
    );
    const seen: string[] = [];
    for (const token of ['A'.repeat(43), 'x']) {
      await page.goto(`${PUBLIC}/shared/room/${token}`);
      await expect(page.getByText('This link is private or has expired.')).toBeVisible();
      const text = await mainText(page);
      expectClean(text);
      seen.push(text.replace(/.*?(This link is private[^.]*\.[^.]*\.).*/, '$1'));
    }
    expect(seen[0]).toBe(seen[1]);
  });

  test('the general sign-in page exists only with web sign-in switched on', async ({ page }) => {
    // The default test server runs without WEB_MEMBER_SIGNIN (staging has it on: checked by curl).
    const res = await page.goto(`${PUBLIC}/sign-in`);
    expect(res?.status()).toBe(404);
  });
});
