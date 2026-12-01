import { describe, it } from 'vitest';
import { analysePlan } from '../analyse';
import { applyPlanCommands } from '../commands';
import { furnitureProblems } from '../furniture/clearance';
import { placeFurniture } from '../furniture/commands';
import { furnishRoom, type FurnishOptions } from '../furniture/furnish';
import { genericFurniture } from '../furniture/generic';
import { sceneLineImage } from '../scene-lines';
import { BENCH_IE_ROOMS, buildBenchPlan, runBenchIe } from './index';

/**
 * Timing harness for the geometry engine (the Rust question, 29 Nov 2026). Skipped unless
 * IE_TIMING_OUT names a file; then it times each step on this machine and writes the medians.
 * Laptop times only: a phone is slower by an amount this file does not know.
 */

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

function time(label: string, runs: number, fn: () => unknown) {
  for (let i = 0; i < 2; i++) fn(); // warm up
  const ms: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    fn();
    ms.push(performance.now() - t);
  }
  return {
    label,
    runs,
    median_ms: Math.round(median(ms) * 100) / 100,
    max_ms: Math.round(Math.max(...ms) * 100) / 100,
  };
}

describe('geometry engine timing (IE_TIMING_OUT)', () => {
  it('times the engine', async () => {
    const out = process.env.IE_TIMING_OUT;
    if (!out) return;
    const rows: ReturnType<typeof time>[] = [];
    const arms: [string, FurnishOptions][] = [
      ['default', {}],
      ['preferClearance', { preferClearance: true }],
      ['full', { preferClearance: true, freeStanding: true, sanitary: true }],
    ];
    rows.push(time('bench-ie-v0, all 10 rooms, default arm', 5, () => runBenchIe()));
    rows.push(
      time('bench-ie-v0, all 10 rooms, full arm', 5, () =>
        runBenchIe(BENCH_IE_ROOMS, { preferClearance: true, freeStanding: true, sanitary: true }),
      ),
    );
    for (const spec of BENCH_IE_ROOMS) {
      const plan = buildBenchPlan(spec);
      for (const [name, opts] of arms)
        rows.push(
          time(`${spec.id}: furnish every room, ${name}`, 5, () => {
            let p = plan;
            for (const r of p.rooms)
              p = applyPlanCommands(p, furnishRoom(p, r.id, 'standard', undefined, opts).commands);
            return p;
          }),
        );
    }
    // Single steps on the busiest room (the 2BHK), furnished.
    const spec = BENCH_IE_ROOMS.find((r) => r.id === 'ie-09-indian-2bhk')!;
    let p = buildBenchPlan(spec);
    for (const r of p.rooms) p = applyPlanCommands(p, furnishRoom(p, r.id, 'standard').commands);
    const level = p.rooms[0]!.level_id;
    rows.push(time('ie-09: analysePlan (one call)', 50, () => analysePlan(p, level)));
    rows.push(time('ie-09: furnitureProblems (one call)', 50, () => furnitureProblems(p, level)));
    const bed = genericFurniture('bed_double')!;
    rows.push(
      time('ie-09: placeFurniture, one double bed', 50, () =>
        placeFurniture(p, bed, p.rooms[0]!.id),
      ),
    );
    const cam = {
      name: 'T',
      level_id: null,
      kind: 'walk' as const,
      target: { x_mm: 0, y_mm: 0, z_mm: 1_500 },
      yaw_deg: 135,
      pitch_deg: 0,
      distance_mm: null,
      eye: { x_mm: 1_000, y_mm: 1_000, z_mm: 1_500 },
    };
    rows.push(
      time('ie-09: sceneLineImage 1024x768', 50, () =>
        sceneLineImage(p, cam, { width_px: 1024, height_px: 768 }),
      ),
    );
    const { writeFileSync } = await import('node:fs');
    writeFileSync(out, JSON.stringify({ node: process.version, rows }, null, 2));
  }, 600_000);
});
