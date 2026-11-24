import { expect, test } from '@playwright/test';

// P8.4-08 (SEO-010, D-P8-29): Largest Contentful Paint and Cumulative Layout Shift on the
// production build, at 360 and 1280 wide, under the Lighthouse mobile throttling (4x CPU slowdown,
// 150 ms latency, 1.6 Mbps down). Interaction to Next Paint needs real input and is not measured
// here. The stub API answers at once and its images are a small brand PNG, so these are page
// numbers, not network-to-API numbers; staging is measured again in phase 3.10.
const BASE = 'http://localhost:3000';
const PAGES = [
  // G-04: the editorial homepage (05_WEBSITE section 8 targets; misses are recorded, not hidden).
  '/',
  '/professionals/rohit-bansal',
  '/professionals/rohit-bansal/work/00000000-0000-4000-8000-000000009501',
];

test.describe('Core Web Vitals (SEO-010)', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'CDP throttling is Chromium only');
  // Timing is only meaningful on a quiet machine: run with WEB_VITALS=1 and --workers=1.
  test.skip(!process.env.WEB_VITALS, 'set WEB_VITALS=1 to measure');

  for (const width of [360, 1280])
    for (const path of PAGES)
      test(`${path} at ${width}`, async ({ page, context, request }, info) => {
        test.skip(info.project.name !== 'desktop', 'measured once, viewport set here');
        // A warm server and a cold browser cache, as Lighthouse measures.
        await request.get(`${BASE}${path}`);
        await page.setViewportSize({ width, height: 800 });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 150,
          downloadThroughput: (1.6 * 1024 * 1024) / 8,
          uploadThroughput: (750 * 1024) / 8,
        });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto(`${BASE}${path}`, { waitUntil: 'load' });
        await page.waitForTimeout(1500);
        const vitals = await page.evaluate(
          () =>
            new Promise<{ lcp: number; cls: number }>((resolve) => {
              let lcp = 0;
              let cls = 0;
              new PerformanceObserver((l) => {
                for (const e of l.getEntries()) lcp = Math.max(lcp, e.startTime);
              }).observe({ type: 'largest-contentful-paint', buffered: true });
              new PerformanceObserver((l) => {
                for (const e of l.getEntries() as (PerformanceEntry & {
                  value: number;
                  hadRecentInput: boolean;
                })[])
                  if (!e.hadRecentInput) cls += e.value;
              }).observe({ type: 'layout-shift', buffered: true });
              setTimeout(() => resolve({ lcp, cls }), 500);
            }),
        );
        info.annotations.push({
          type: 'web-vitals',
          description: `${path} @${width}: LCP ${Math.round(vitals.lcp)} ms, CLS ${vitals.cls.toFixed(3)}`,
        });
        // The numbers go into the phase record (P8.4-08).
        process.stdout.write(
          `WEB-VITALS ${path} @${width}: LCP ${Math.round(vitals.lcp)} ms, CLS ${vitals.cls.toFixed(3)}\n`,
        );
        expect(vitals.lcp).toBeLessThanOrEqual(2500);
        expect(vitals.cls).toBeLessThanOrEqual(0.1);
      });
});
