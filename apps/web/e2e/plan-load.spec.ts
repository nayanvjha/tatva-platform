import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { type Browser, devices, expect, type Page, test } from '@playwright/test';

// MVP-T52: how long Plan Studio takes to reach its first usable frame, on a mid laptop and on a
// phone browser. Not part of the default run. On a quiet machine (no other check running), after
// `pnpm --filter @tatva/web build`:
//   PLAN_STUDIO_E2E=on PLAN_LOAD=1 PLAN_LOAD_LABEL=before \
//     pnpm --filter @tatva/web exec playwright test --project=plan-load --workers=1
// It writes load-<label>.json and load-<label>.md to PLAN_LOAD_OUT (default
// test-results/plan-load). Each run is a fresh browser context, so nothing is cached.
//
// "First usable frame" means: the "Opening Plan Studio" placeholder is gone and the first
// enabled button of the studio is on screen (the home), or the 2D plan is on screen (the editor,
// opened from a test plan). The time is read in the page (performance.now(), from navigation
// start) on the animation frame that first meets the condition.
//
// The two profiles are stand-ins, not real devices (the founder's phones are walked in MVP-T50):
//   laptop: 1440 by 900, CPU slowed 2 times, network not slowed.
//   phone:  Pixel 7 size and touch, CPU slowed 4 times, network 150 ms round trip and 1.6 Mbit/s
//           down (the Lighthouse mobile settings).
const BASE = 'http://localhost:3000';
const RUNS = Number(process.env.PLAN_LOAD_RUNS ?? 5);
const LABEL = process.env.PLAN_LOAD_LABEL ?? 'after';
const OUT = process.env.PLAN_LOAD_OUT ?? 'test-results/plan-load';

const PROFILES = {
  laptop: {
    use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    cpu: 2,
    net: null,
  },
  phone: {
    use: { ...devices['Pixel 7'] },
    cpu: 4,
    net: { latency: 150, downloadThroughput: 204_800, uploadThroughput: 93_750 },
  },
} as const;
type ProfileName = keyof typeof PROFILES;

const VIEWS = {
  home: { path: '/studio/plan', ready: 'home' },
  editor: { path: '/studio/plan?fixture=grid-50', ready: 'editor' },
} as const;
type ViewName = keyof typeof VIEWS;

interface Run {
  usable_ms: number;
  script_kb: number;
}

/** In the page: resolves with performance.now() on the first frame the view is usable. */
function firstUsable(page: Page, ready: 'home' | 'editor'): Promise<number> {
  return page.evaluate(
    (kind) =>
      new Promise<number>((resolve) => {
        const check = () => {
          const opening = [...document.querySelectorAll('[role="status"]')].some((n) =>
            n.textContent?.includes('Opening Plan Studio'),
          );
          let ok = false;
          if (!opening) {
            if (kind === 'editor') {
              ok = !!document.querySelector('svg[role="application"] [data-kind="wall"]');
            } else {
              const b = document.querySelector('main button:not([disabled])');
              ok = !!b && (b as HTMLElement).getClientRects().length > 0;
            }
          }
          if (ok) resolve(performance.now());
          else requestAnimationFrame(check);
        };
        check();
      }),
    ready,
  );
}

async function oneRun(browser: Browser, profile: ProfileName, view: ViewName): Promise<Run> {
  const p = PROFILES[profile];
  const context = await browser.newContext(p.use);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
    if (p.net) {
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, ...p.net });
    }
  } catch (e) {
    // Never report unthrottled numbers as throttled.
    throw new Error(`Throttling is not available, so nothing was measured: ${String(e)}`);
  }
  let scriptBytes = 0;
  // Bytes on the wire (compressed), as the phone downloads them.
  const sized: Promise<void>[] = [];
  page.on('requestfinished', (req) => {
    if (req.resourceType() !== 'script') return;
    sized.push(
      req.sizes().then(
        (s) => void (scriptBytes += s.responseBodySize),
        () => undefined,
      ),
    );
  });
  await page.goto(`${BASE}${VIEWS[view].path}`, { waitUntil: 'commit' });
  const usable = await firstUsable(page, VIEWS[view].ready);
  await page.waitForLoadState('load');
  await Promise.all(sized);
  await context.close();
  return { usable_ms: Math.round(usable), script_kb: Math.round(scriptBytes / 1024) };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

test.describe('Plan Studio first usable frame (MVP-T52)', () => {
  test.skip(!process.env.PLAN_LOAD, 'set PLAN_LOAD=1 (and PLAN_STUDIO_E2E=on) to run');

  test('home and editor on a mid laptop and a phone browser', async ({ browser }) => {
    test.setTimeout(20 * 60_000);
    const rows: {
      profile: ProfileName;
      view: ViewName;
      runs: Run[];
      median_ms: number;
      script_kb: number;
    }[] = [];
    for (const profile of Object.keys(PROFILES) as ProfileName[]) {
      for (const view of Object.keys(VIEWS) as ViewName[]) {
        // One warm-up run (the server compiles nothing, but its own caches fill), not counted.
        await oneRun(browser, profile, view);
        const runs: Run[] = [];
        for (let i = 0; i < RUNS; i++) runs.push(await oneRun(browser, profile, view));
        rows.push({
          profile,
          view,
          runs,
          median_ms: median(runs.map((r) => r.usable_ms)),
          script_kb: median(runs.map((r) => r.script_kb)),
        });
      }
    }
    for (const r of rows) expect(r.median_ms).toBeGreaterThan(0);

    mkdirSync(OUT, { recursive: true });
    const meta = {
      label: LABEL,
      runs: RUNS,
      machine: `${os.cpus()[0]?.model ?? 'unknown cpu'}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 2 ** 30)} GB`,
      when: new Date().toISOString(),
    };
    writeFileSync(join(OUT, `load-${LABEL}.json`), JSON.stringify({ ...meta, rows }, null, 2));
    const md = [
      `# Plan Studio first usable frame: ${LABEL}`,
      '',
      `${meta.when}. ${meta.machine}. Median of ${RUNS} cold runs after one warm-up.`,
      '',
      '| Profile | View | First usable (ms, median) | Every run (ms) | Script transferred (KB) |',
      '|---|---|---|---|---|',
      ...rows.map(
        (r) =>
          `| ${r.profile} | ${r.view} | ${r.median_ms} | ${r.runs.map((x) => x.usable_ms).join(', ')} | ${r.script_kb} |`,
      ),
      '',
    ].join('\n');
    writeFileSync(join(OUT, `load-${LABEL}.md`), md);
  });
});
