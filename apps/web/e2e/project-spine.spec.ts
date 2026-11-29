import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * G-10: the member shell's Projects, project overview and Library with the project spine on (the
 * stub's STUB_SPINE fixtures). Runs only with SPINE_E2E=on; screenshots at 375, 768 and 1280 px go
 * to G10_SHOTS. Axe on each page.
 */
const on = process.env.SPINE_E2E === 'on';
const SHOTS = process.env.G10_SHOTS;
const PID = '00000000-0000-4000-8000-00000000a010';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

test.skip(!on, 'SPINE_E2E=on only');

test.beforeEach(async ({ context, page }) => {
  // The test server does not proxy /api (no rewrite outside local); send the browser's reads to the stub.
  await page.route('**/api/v1/**', async (route) => {
    const u = new URL(route.request().url());
    const r = await route.fetch({ url: `http://127.0.0.1:4100${u.pathname}${u.search}` });
    await route.fulfill({ response: r });
  });
  await context.addCookies([
    {
      name: '__Host-tatva_member',
      value: 'e2e-spine',
      domain: 'localhost',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
});

const PAGES = [
  { name: 'projects', path: '/projects', heading: 'Projects' },
  { name: 'project', path: `/projects/${PID}`, heading: 'Our flat in Whitefield' },
  { name: 'library', path: '/library', heading: 'Library' },
];

for (const p of PAGES) {
  test(`${p.name}: renders, passes axe, and is captured at three widths`, async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'one capture run');
    await page.goto(`http://localhost:3000${p.path}`);
    await expect(page.getByRole('heading', { level: 1, name: p.heading })).toBeVisible();
    await page.addScriptTag({ path: AXE });
    const serious = await page.evaluate(async () => {
      const w = window as unknown as {
        axe: {
          run: (c: Element, o: object) => Promise<{ violations: { id: string; impact: string }[] }>;
        };
      };
      const r = await w.axe.run(document.body, { resultTypes: ['violations'] });
      return r.violations
        .filter((x) => x.impact === 'serious' || x.impact === 'critical')
        .map((x) => x.id);
    });
    expect(serious).toEqual([]);
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const scroll = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(scroll, `no sideways scroll at ${width}`).toBeLessThanOrEqual(0);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: `${SHOTS}/${p.name}-${width}.png`, fullPage: true });
      }
    }
  });
}

test('the project shows kinds, people with roles and steps; no placeholder actions', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  await page.goto(`http://localhost:3000/projects/${PID}`);
  await expect(page.getByRole('button', { name: 'Plans (1)' })).toBeVisible();
  await expect(page.getByTestId('people')).toContainText('Ravi');
  await expect(page.getByTestId('people')).toContainText('Can edit');
  await expect(page.getByText('Choose the counter stone')).toBeVisible();
  await expect(page.getByText(/Open in Studio|Send to Canvas|Animate/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Plans (1)' }).click();
  await expect(page.getByTestId('asset-card')).toHaveCount(1);
});

test('the library filters by Made with AI', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one run');
  await page.goto('http://localhost:3000/library');
  await expect(page.getByTestId('asset-card')).toHaveCount(6);
  await page.getByRole('button', { name: 'Made with AI' }).click();
  await expect(page.getByTestId('asset-card')).toHaveCount(1);
  await expect(page).toHaveURL(/made_with_ai=true/);
});
