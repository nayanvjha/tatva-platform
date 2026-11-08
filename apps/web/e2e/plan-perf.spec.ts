import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';

// DS-027: frame times of the plan canvas at 50, 200 and 400 walls with the CPU slowed 4 times.
// Not part of the default run. On a quiet machine (no other check running), after
// `pnpm --filter @tatva/web build`:
//   PLAN_STUDIO_E2E=on PLAN_PERF=1 PLAN_PERF_LABEL=before \
//     pnpm --filter @tatva/web exec playwright test --project=plan-perf --workers=1
// It writes perf-<label>.json and perf-<label>.md to PLAN_PERF_OUT (default
// test-results/plan-perf). Run once on the commit before the canvas change ("before") and once
// on the branch tip ("after"); copy both files to records/DS-027/.
const BASE = 'http://localhost:3000';
const SIZES = [50, 200, 400] as const;
const SCENARIOS = ['pan', 'zoom', 'hover_wall_tool', 'drag_wall', 'drag_node'] as const;
type Scenario = (typeof SCENARIOS)[number];
const SCENARIO_MS = 3_000;
const RUNS = Number(process.env.PLAN_PERF_RUNS ?? 3);
const LABEL = process.env.PLAN_PERF_LABEL ?? 'after';
const OUT = process.env.PLAN_PERF_OUT ?? 'test-results/plan-perf';
const FRAME_MS = 1_000 / 60;

interface Sample {
  frames: number[];
  loaf: number[];
  inputDelay: number[];
  windowMs: number;
}

interface Stats {
  p50_ms: number;
  p95_ms: number;
  max_ms: number;
  dropped_share: number;
  long_frames: number;
  input_p50_ms: number;
  input_p95_ms: number;
}

function pct(xs: number[], p: number) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
}

function median(xs: number[]) {
  return pct(xs, 50);
}

function stats(s: Sample): Stats {
  const expected = s.windowMs / FRAME_MS;
  const round = (x: number) => Math.round(x * 10) / 10;
  return {
    p50_ms: round(pct(s.frames, 50)),
    p95_ms: round(pct(s.frames, 95)),
    max_ms: round(Math.max(0, ...s.frames)),
    dropped_share: Math.round(Math.max(0, 1 - s.frames.length / expected) * 1000) / 1000,
    long_frames: s.loaf.length,
    input_p50_ms: round(pct(s.inputDelay, 50)),
    input_p95_ms: round(pct(s.inputDelay, 95)),
  };
}

function machine(browserVersion: string) {
  const run = (cmd: string) => {
    try {
      return execSync(cmd, { encoding: 'utf8', timeout: 5_000 }).trim();
    } catch {
      return 'not recorded';
    }
  };
  return {
    model: process.platform === 'darwin' ? run('sysctl -n hw.model') : run('hostname'),
    cpu: os.cpus()[0]?.model ?? 'unknown',
    cores: os.cpus().length,
    memory_gb: Math.round(os.totalmem() / 1024 ** 3),
    os: `${os.platform()} ${os.release()}`,
    browser: `Chromium ${browserVersion}`,
    power:
      process.platform === 'darwin'
        ? run('pmset -g batt').split('\n')[0]!
        : (process.env.PLAN_PERF_POWER ?? 'not recorded'),
    cpu_throttle: 4,
    viewport: '1440 x 900, device scale 1',
  };
}

/** Plan millimetres to page pixels, through the canvas's own screen matrix. */
async function toScreen(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => {
      const svg = document.querySelector('svg[role="application"]') as SVGSVGElement;
      const m = svg.getScreenCTM()!;
      return { x: m.a * px! + m.c * py! + m.e, y: m.b * px! + m.d * py! + m.f };
    },
    [x, y],
  );
}

async function centreOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`Nothing to measure: ${selector} is not on screen`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The id of the wall piece nearest the middle of the canvas. */
async function middleWall(page: Page) {
  return page.evaluate(() => {
    const svg = document.querySelector('svg[role="application"]')!;
    const r = svg.getBoundingClientRect();
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    let best = { id: '', d: Infinity };
    for (const el of svg.querySelectorAll('polygon[data-kind="wall"]')) {
      const b = el.getBoundingClientRect();
      const d = Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
      if (d < best.d) best = { id: el.getAttribute('data-id')!, d };
    }
    return best.id;
  });
}

async function startRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __perf: Sample & { stop: boolean; t0: number } };
    const rec = { frames: [] as number[], loaf: [] as number[], inputDelay: [] as number[] };
    const pending: number[] = [];
    let last = performance.now();
    const t0 = last;
    w.__perf = { ...rec, windowMs: 0, stop: false, t0 };
    const tick = (now: number) => {
      w.__perf.frames.push(now - last);
      last = now;
      while (pending.length) w.__perf.inputDelay.push(now - pending.shift()!);
      if (!w.__perf.stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    addEventListener('pointermove', (e) => pending.push(e.timeStamp), { capture: true });
    addEventListener('wheel', (e) => pending.push(e.timeStamp), { capture: true });
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__perf.loaf.push(e.duration);
      }).observe({ type: 'long-animation-frame', buffered: false });
    } catch {
      // Long animation frames are not reported in this browser; frame times still are.
    }
  });
}

async function stopRecorder(page: Page): Promise<Sample> {
  return page.evaluate(() => {
    const w = window as unknown as { __perf: Sample & { stop: boolean; t0: number } };
    w.__perf.stop = true;
    return {
      frames: w.__perf.frames.slice(1),
      loaf: w.__perf.loaf,
      inputDelay: w.__perf.inputDelay,
      windowMs: performance.now() - w.__perf.t0,
    };
  });
}

/** Moves the mouse along a loop around `c` for the scenario's time. */
async function loop(page: Page, c: { x: number; y: number }, r: number, axis?: 'x' | 'y') {
  const t0 = Date.now();
  let i = 0;
  while (Date.now() - t0 < SCENARIO_MS) {
    const a = (i++ / 30) * Math.PI * 2;
    const dx = axis === 'y' ? 0 : Math.cos(a) * r;
    const dy = axis === 'x' ? 0 : Math.sin(a) * r;
    await page.mouse.move(c.x + dx, c.y + dy);
  }
}

async function runScenario(page: Page, size: number, scenario: Scenario): Promise<Sample> {
  const cdp = await page.context().newCDPSession(page);
  await page.goto(`${BASE}/studio/plan?fixture=grid-${size}`, { waitUntil: 'load' });
  await expect(page.getByText('Test plan', { exact: true })).toBeVisible();
  await expect(page.locator('svg[role="application"] [data-kind="wall"]').first()).toBeVisible();
  try {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  } catch (e) {
    // Never report unthrottled numbers as throttled.
    throw new Error(`CPU throttling is not available, so nothing was measured: ${String(e)}`);
  }
  const svg = page.locator('svg[role="application"]');
  await svg.click({ position: { x: 5, y: 5 } });
  const box = (await svg.boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const centreWall = `svg[role="application"] polygon[data-kind="wall"][data-id="${await middleWall(page)}"]`;

  if (scenario === 'pan') {
    await page.keyboard.press('h');
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.down();
    await startRecorder(page);
    await loop(page, mid, 150);
    const s = await stopRecorder(page);
    await page.mouse.up();
    return s;
  }
  if (scenario === 'zoom') {
    await page.mouse.move(mid.x, mid.y);
    await startRecorder(page);
    const t0 = Date.now();
    let i = 0;
    while (Date.now() - t0 < SCENARIO_MS) await page.mouse.wheel(0, i++ % 8 < 4 ? -100 : 100);
    return stopRecorder(page);
  }
  if (scenario === 'hover_wall_tool') {
    await page.keyboard.press('w');
    const start = await toScreen(page, 4_500, 4_500);
    await page.mouse.click(start.x, start.y);
    await startRecorder(page);
    await loop(page, mid, 200);
    const s = await stopRecorder(page);
    await page.keyboard.press('Escape');
    return s;
  }
  if (scenario === 'drag_wall') {
    await page.keyboard.press('v');
    const c = await centreOf(page, centreWall);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await startRecorder(page);
    await loop(page, c, 80, 'y');
    const s = await stopRecorder(page);
    await page.mouse.up();
    return s;
  }
  // drag_node: select a wall so its end handles show, then drag one.
  await page.keyboard.press('v');
  const c = await centreOf(page, centreWall);
  await page.mouse.click(c.x, c.y);
  const n = await centreOf(page, 'svg[role="application"] circle[data-kind="node"]');
  await page.mouse.move(n.x, n.y);
  await page.mouse.down();
  await startRecorder(page);
  await loop(page, n, 60);
  const s = await stopRecorder(page);
  await page.mouse.up();
  return s;
}

test.describe('Plan canvas performance (DS-027)', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'CDP throttling is Chromium only');
  test.skip(!process.env.PLAN_PERF, 'set PLAN_PERF=1 (and PLAN_STUDIO_E2E=on) to measure');
  test.setTimeout(30 * 60_000);

  test('frame times at 50, 200 and 400 walls', async ({ page, browser }) => {
    await page.setViewportSize({ width: 1_440, height: 900 });
    const results: Record<string, Record<Scenario, Stats & { runs: Stats[] }>> = {};
    for (const size of SIZES) {
      const per = {} as Record<Scenario, Stats & { runs: Stats[] }>;
      for (const scenario of SCENARIOS) {
        const runs: Stats[] = [];
        for (let r = 0; r < RUNS; r++) runs.push(stats(await runScenario(page, size, scenario)));
        const keys = Object.keys(runs[0]!) as (keyof Stats)[];
        const med = Object.fromEntries(keys.map((k) => [k, median(runs.map((x) => x[k]))]));
        per[scenario] = { ...(med as unknown as Stats), runs };
      }
      results[`walls_${size}`] = per;
    }
    const report = {
      prompt: 'DS-027',
      label: LABEL,
      measured_at: new Date().toISOString(),
      method:
        'Playwright, Chromium, CPU throttled 4x through CDP, 3 s per scenario, median of runs. ' +
        'Frame time is the gap between requestAnimationFrame callbacks; input delay is from a ' +
        'pointer or wheel event to the next frame; dropped share is 1 less frames seen over ' +
        'frames expected at 60 Hz.',
      runs: RUNS,
      machine: machine(browser.version()),
      results,
    };
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, `perf-${LABEL}.json`), `${JSON.stringify(report, null, 2)}\n`);
    const rows = Object.entries(results).flatMap(([k, per]) =>
      SCENARIOS.map(
        (s) =>
          `| ${k.replace('walls_', '')} | ${s} | ${per[s].p50_ms} | ${per[s].p95_ms} | ${per[s].max_ms} | ${per[s].dropped_share} | ${per[s].input_p95_ms} |`,
      ),
    );
    writeFileSync(
      join(OUT, `perf-${LABEL}.md`),
      [
        `# Plan canvas frame times (${LABEL})`,
        '',
        '| Walls | Scenario | p50 ms | p95 ms | max ms | dropped share | input p95 ms |',
        '|---|---|---|---|---|---|---|',
        ...rows,
        '',
      ].join('\n'),
    );
  });
});
