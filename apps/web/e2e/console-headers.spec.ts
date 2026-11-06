import { expect, test } from '@playwright/test';
import { signInStaff } from './session';

const ADMIN = 'http://admin.localhost:3000';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// TC14.4 item 9 (D-TC-114): every Studio and library console page answers with the nonce
// Content-Security-Policy, no framing, no indexing and Cache-Control no-store (src/proxy.ts), so a
// staff page is never kept by a shared cache or shown inside another site. Over the stub API.

const PAGES = [
  ['Studio designs', '/studio'],
  ['Add a design', '/studio?view=add'],
  ['Studio categories', '/studio?view=categories'],
  ['Library assets', '/studio/library'],
  ['Library assets, published tab', '/studio/library?status=published'],
  ['Library asset', `/studio/library/${id(221)}`],
  ['Library sources and licences', '/studio/library/sources'],
] as const;

test.describe('console security headers (TC14.4)', () => {
  for (const [name, path] of PAGES) {
    test(`${name}: nonce CSP, no framing, no indexing, no-store`, async ({ page, context }) => {
      await signInStaff(context, 'ops');
      const res = await page.goto(`${ADMIN}${path}`);
      expect(res?.status()).toBe(200);
      const headers = res!.headers();
      const csp = headers['content-security-policy'] ?? '';
      expect(csp).toContain("default-src 'self'");
      expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("form-action 'self'");
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['x-robots-tag']).toBe('noindex, nofollow');
      expect(headers['cache-control']).toContain('no-store');
      // A fresh nonce on every request (the browser resolves *.localhost; Node's lookup may not).
      const again = (await page.reload())?.headers()['content-security-policy'];
      expect(again).toBeDefined();
      expect(again).not.toBe(csp);
    });
  }

  test('signed out, a console page sends to sign-in first', async ({ page }) => {
    await page.goto(`${ADMIN}/studio/library`);
    await expect(page).toHaveURL(`${ADMIN}/login?next=%2Fstudio%2Flibrary`);
  });
});
