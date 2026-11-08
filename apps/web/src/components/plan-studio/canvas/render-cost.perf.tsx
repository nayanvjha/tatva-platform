// @vitest-environment jsdom
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { GRID_PLAN_SIZES, gridPlan } from '@tatva/design';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { type EditorDriver, installDom, mountEditor } from './test-harness';

/**
 * DS-027 render cost per pointer event, in Node with jsdom (no layout, no paint, no CPU
 * throttling). It times the JavaScript a pointer event costs (handler, React render and commit
 * into the DOM) and the React render time from the Profiler, at 50, 200 and 400 walls. This is a
 * proxy for the browser frame times of `e2e/plan-perf.spec.ts`, not a replacement: run with
 *   pnpm --filter @tatva/web exec vitest run --config vitest.perf.config.ts
 * with PLAN_COST_LABEL=before or after. Output: test-results/plan-render-cost/cost-<label>.json.
 */
const LABEL = process.env.PLAN_COST_LABEL ?? 'after';
const OUT = process.env.PLAN_COST_OUT ?? 'test-results/plan-render-cost';
const EVENTS = 60;
const WARM = 10;
const RUNS = 3;
// DS-028 adds two drags with a selection active: a two-wall set and a selected room.
const ALL_SCENARIOS = [
  'hover_wall_tool',
  'pan',
  'zoom',
  'drag_wall',
  'drag_node',
  'drag_group',
  'drag_room',
] as const;
type Scenario = (typeof ALL_SCENARIOS)[number];
// PLAN_COST_SCENARIOS and PLAN_COST_SIZES (comma lists) run a subset.
const SCENARIOS = ALL_SCENARIOS.filter(
  (s) => !process.env.PLAN_COST_SCENARIOS || process.env.PLAN_COST_SCENARIOS.split(',').includes(s),
);
const SIZES = GRID_PLAN_SIZES.filter(
  (n) => !process.env.PLAN_COST_SIZES || process.env.PLAN_COST_SIZES.split(',').includes(String(n)),
);

let renderMs = 0;
const onRender = (_id: string, _phase: string, actual: number) => {
  renderMs += actual;
};

function pct(xs: number[], p: number) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}
const r2 = (x: number) => Math.round(x * 100) / 100;

function middleWall(d: EditorDriver, cx: number, cy: number) {
  let best: { el: Element; d: number } | null = null;
  for (const el of d.host.querySelectorAll('polygon[data-kind="wall"]')) {
    const pts = el
      .getAttribute('points')!
      .split(' ')
      .map((p) => p.split(',').map(Number));
    const x = pts.reduce((a, p) => a + p[0]!, 0) / pts.length;
    const y = pts.reduce((a, p) => a + p[1]!, 0) / pts.length;
    const dd = Math.hypot(x - cx, y - cy);
    if (!best || dd < best.d) best = { el, d: dd };
  }
  const pts = best!.el
    .getAttribute('points')!
    .split(' ')
    .map((p) => p.split(',').map(Number));
  return {
    el: best!.el,
    x: pts.reduce((a, p) => a + p[0]!, 0) / pts.length,
    y: pts.reduce((a, p) => a + p[1]!, 0) / pts.length,
  };
}

function measure(size: number, scenario: Scenario) {
  const plan = gridPlan(size as 50);
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const d = mountEditor(`cost-${size}-${scenario}`, plan, onRender);
  const wall = ['hover_wall_tool', 'pan', 'zoom', 'drag_room'].includes(scenario)
    ? null
    : middleWall(d, cx, cy);
  const ring = (i: number, r: number) => [
    cx + Math.cos((i / 20) * Math.PI * 2) * r,
    cy + Math.sin((i / 20) * Math.PI * 2) * r,
  ];
  let step: (i: number) => void;
  if (scenario === 'hover_wall_tool') {
    d.key('w');
    d.click(cx + 150, cy + 150);
    step = (i) => {
      const [x, y] = ring(i, 2_000);
      d.pointer('pointermove', x!, y!);
    };
  } else if (scenario === 'pan') {
    d.key('h');
    d.pointer('pointerdown', cx, cy);
    step = (i) => {
      const [x, y] = ring(i, 1_500);
      d.pointer('pointermove', x!, y!);
    };
  } else if (scenario === 'zoom') {
    step = (i) => d.wheel(cx, cy, i % 8 < 4 ? -100 : 100);
  } else if (scenario === 'drag_group') {
    // Two walls selected (click, then Shift-click a neighbour), then drag the first.
    d.key('v');
    d.click(wall!.x, wall!.y, wall!.el);
    const other = middleWall(d, wall!.x + 2_500, wall!.y + 2_500);
    d.pointer('pointerdown', other.x, other.y, other.el, { shiftKey: true });
    d.pointer('pointerup', other.x, other.y, other.el, { shiftKey: true });
    d.pointer('pointerdown', wall!.x, wall!.y, wall!.el);
    step = (i) => d.pointer('pointermove', wall!.x + (i % 10) * 60, wall!.y + (i % 10) * 60);
  } else if (scenario === 'drag_room') {
    d.key('v');
    const room = d.host.querySelector('polygon[data-kind="room"]');
    if (!room) throw new Error('The test plan has no room');
    const pts = room
      .getAttribute('points')!
      .split(' ')
      .map((p) => p.split(',').map(Number));
    const rx = pts.reduce((a, p) => a + p[0]!, 0) / pts.length;
    const ry = pts.reduce((a, p) => a + p[1]!, 0) / pts.length;
    d.click(rx, ry, room);
    d.pointer('pointerdown', rx, ry, room);
    step = (i) => d.pointer('pointermove', rx + (i % 10) * 60, ry);
  } else if (scenario === 'drag_wall') {
    d.key('v');
    d.pointer('pointerdown', wall!.x, wall!.y, wall!.el);
    step = (i) => d.pointer('pointermove', wall!.x + (i % 10) * 60, wall!.y + (i % 10) * 60);
  } else {
    d.key('v');
    d.click(wall!.x, wall!.y, wall!.el);
    const node = d.find('circle[data-kind="node"]');
    const nx = Number(node.getAttribute('cx'));
    const ny = Number(node.getAttribute('cy'));
    d.pointer('pointerdown', nx, ny, node);
    step = (i) => d.pointer('pointermove', nx + 400 + (i % 10) * 50, ny + 300);
  }
  const wall_ms: number[] = [];
  const react_ms: number[] = [];
  for (let i = 0; i < WARM + EVENTS; i++) {
    renderMs = 0;
    const t0 = performance.now();
    step(i);
    const t = performance.now() - t0;
    if (i >= WARM) {
      wall_ms.push(t);
      react_ms.push(renderMs);
    }
  }
  d.unmount();
  return {
    event_p50_ms: r2(pct(wall_ms, 50)),
    event_p95_ms: r2(pct(wall_ms, 95)),
    event_max_ms: r2(Math.max(...wall_ms)),
    react_render_p50_ms: r2(pct(react_ms, 50)),
    react_render_p95_ms: r2(pct(react_ms, 95)),
  };
}

beforeEach(() => {
  installDom();
  window.localStorage.clear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

it('measures the render cost per pointer event', { timeout: 20 * 60_000 }, () => {
  const results: Record<string, Record<string, unknown>> = {};
  for (const size of SIZES) {
    const per: Record<string, unknown> = {};
    for (const scenario of SCENARIOS) {
      const runs = Array.from({ length: RUNS }, () => measure(size, scenario));
      const keys = Object.keys(runs[0]!) as (keyof (typeof runs)[number])[];
      per[scenario] = {
        ...Object.fromEntries(
          keys.map((k) => [
            k,
            pct(
              runs.map((r) => r[k]),
              50,
            ),
          ]),
        ),
        runs,
      };
    }
    results[`walls_${size}`] = per;
  }
  const report = {
    prompt: 'DS-027 (DS-028 adds drag_group and drag_room)',
    label: LABEL,
    measured_at: new Date().toISOString(),
    method:
      `Vitest with jsdom, real Editor and Canvas2D, ${EVENTS} timed events after ${WARM} warm-up ` +
      `per scenario, median of ${RUNS} runs. event = wall time of one dispatched pointer or ` +
      'wheel event including the React commit; react_render = Profiler actualDuration. No ' +
      'layout, paint or CPU throttling: a proxy for the browser script, not frame times.',
    machine: {
      cpu: os.cpus()[0]?.model ?? 'unknown',
      cores: os.cpus().length,
      memory_gb: Math.round(os.totalmem() / 1024 ** 3),
      os: `${os.platform()} ${os.release()}`,
      node: process.version,
      react_build: 'development (Profiler timings)',
    },
    results,
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `cost-${LABEL}.json`), `${JSON.stringify(report, null, 2)}\n`);
  expect(Object.keys(results)).toHaveLength(SIZES.length);
});
