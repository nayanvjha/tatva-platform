import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// EC-022 (D-EC-2204, D-EC-2205): two automated release checks over the main home design ecosystem
// guest pages, in the desktop and phone projects, against the stub API (catalogue on and empty).
//   1. Spec 12.1.4: no button that does nothing. Every visible, enabled <button> must have a React
//      click or pointer handler, submit a form, or open a popover; every <a> must have an href.
//      React keeps a node's props on the element (the `__reactProps$` key, also in production
//      builds), so the handler check reads what React will call, not a guess from the markup.
//   2. Spec 12.13.3: measured contrast. axe-core (MPL-2.0, D-DS-094, already a dependency) measures
//      the contrast ratio of every visible text and background pair on the page against WCAG 2 AA
//      (4.5 to 1, or 3 to 1 for large text). Any failure fails the test with the measured ratio.
// The phone app's pressables are covered by its own screen tests and the founder walk (record 29).
const PUBLIC = 'http://localhost:3000';
const AXE = createRequire(join(process.cwd(), 'package.json')).resolve('axe-core/axe.min.js');

const PAGES = [
  '/',
  '/products',
  '/products/bed',
  '/products/search?q=walnut+bed',
  '/help',
  '/ideas',
  '/supplier/sign-in',
  '/shared/room/x',
  '/products/item/not-a-uuid',
];

/** Lists every visible control on the page that would do nothing when pressed. */
async function deadControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const describe = (el: Element) =>
      `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 60)}"`;
    const reactProps = (el: Element): Record<string, unknown> => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
      return key ? ((el as unknown as Record<string, Record<string, unknown>>)[key] ?? {}) : {};
    };
    const HANDLERS = ['onClick', 'onPointerDown', 'onPointerUp', 'onMouseDown', 'onKeyDown'];
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll('button, [role="button"]'))) {
      if (!visible(el)) continue;
      if (el instanceof HTMLButtonElement && el.disabled) continue;
      if (el.getAttribute('aria-disabled') === 'true') continue;
      const props = reactProps(el);
      if (HANDLERS.some((h) => typeof props[h] === 'function')) continue;
      if (el instanceof HTMLButtonElement) {
        if (el.type === 'submit' && el.form) continue;
        if (el.type === 'reset' && el.form) continue;
        if (el.hasAttribute('popovertarget') || el.hasAttribute('commandfor')) continue;
      }
      // A summary-like control inside <details> toggles natively.
      if (el.closest('summary')) continue;
      bad.push(describe(el));
    }
    for (const a of Array.from(document.querySelectorAll('a'))) {
      if (!visible(a)) continue;
      const href = a.getAttribute('href');
      const props = reactProps(a);
      if (href && href !== '#' && !href.startsWith('javascript:')) continue;
      if (HANDLERS.some((h) => typeof props[h] === 'function')) continue;
      bad.push(describe(a));
    }
    return bad;
  });
}

interface AxeNode {
  target: string[];
  any: { data?: { contrastRatio?: number; expectedContrastRatio?: string } | null }[];
}
interface AxeResult {
  violations: { id: string; nodes: AxeNode[] }[];
  passes: { id: string; nodes: AxeNode[] }[];
}

/** Measures every text and background pair with axe-core's color-contrast rule. */
async function contrast(page: Page) {
  await page.addScriptTag({ path: AXE });
  const result = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: { run: (ctx: Element, o: object) => Promise<AxeResult> };
    };
    return w.axe.run(document.body, {
      runOnly: { type: 'rule', values: ['color-contrast'] },
      resultTypes: ['violations', 'passes'],
    });
  });
  const ratios = (nodes: AxeNode[]) =>
    nodes.flatMap((n) =>
      n.any.map((c) => c.data?.contrastRatio).filter((r): r is number => typeof r === 'number'),
    );
  const failures = result.violations.flatMap((v) =>
    v.nodes.map(
      (n) =>
        `${n.target.join(' ')}: ${n.any[0]?.data?.contrastRatio ?? '?'} to 1, needs ${n.any[0]?.data?.expectedContrastRatio ?? '4.5:1'}`,
    ),
  );
  const measured = ratios(result.passes.flatMap((p) => p.nodes));
  return {
    failures,
    measured: measured.length,
    lowest: measured.length ? Math.min(...measured) : null,
  };
}

test.describe('release checks on the ecosystem guest pages (EC-022)', () => {
  test.beforeEach(async ({ page }) => {
    // G-03: pages send product events to /api/v1/events; this test server has no API behind /api
    // (staging routes it to the API), so the stub answers as the API does.
    await page.route('**/api/v1/events', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"results":[]}' }),
    );
    // The shared room page asks the API in the browser; answer as staging does for any token.
    await page.route('**/api/v1/rooms/shared/**', (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'NOT_FOUND', message: 'Not found.', details: {}, request_id: 'e2e' },
        }),
      }),
    );
  });

  test('self-check: the two checks catch a dead button, a dead link and faint text', async ({
    page,
  }) => {
    await page.goto(`${PUBLIC}/products`);
    await page.waitForLoadState('networkidle');
    // React's props are readable on this page, so a live control is told apart from a dead one.
    const reactSeen = await page.evaluate(() =>
      Array.from(document.querySelectorAll('*')).some((el) =>
        Object.keys(el).some((k) => k.startsWith('__reactProps$')),
      ),
    );
    expect(reactSeen).toBe(true);
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.style.background = '#ffffff';
      box.innerHTML =
        '<button type="button">Dead button</button><a>Dead link</a>' +
        '<p style="color:#dddddd;font-size:14px">Faint words</p>';
      document.body.prepend(box);
    });
    const dead = await deadControls(page);
    expect(dead).toEqual(expect.arrayContaining(['button "Dead button"', 'a "Dead link"']));
    const c = await contrast(page);
    expect(c.failures.length).toBeGreaterThan(0);
  });

  for (const path of PAGES) {
    test(`${path}: no button or link that does nothing, every text pair meets AA contrast`, async ({
      page,
    }) => {
      await page.goto(`${PUBLIC}${path}`);
      await page.waitForLoadState('networkidle');
      expect(await deadControls(page), `dead controls on ${path}`).toEqual([]);
      const c = await contrast(page);
      expect(c.failures, `contrast on ${path}`).toEqual([]);
      // Every page has text, so axe must have measured at least one pair.
      expect(c.measured, `pairs measured on ${path}`).toBeGreaterThan(0);
      test.info().annotations.push({
        type: 'contrast',
        description: `${path}: ${c.measured} pairs measured, lowest ${c.lowest?.toFixed(2)} to 1`,
      });
    });
  }
});
