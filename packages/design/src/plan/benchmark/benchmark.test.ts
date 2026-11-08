import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  multiFloorFixtures,
  PLAN_FIXTURE_LABEL,
  planFixtures,
  runMultiFloorBenchmark,
  runPlanBenchmark,
} from './index';

/**
 * DS-019 sub-task 16: the hard targets over every fixture (validity, reachability, `must`
 * adjacency, refusals and determinism, each 100 per cent for v2). One test per fixture keeps each
 * well under the 30 s limit on a loaded laptop. `should` adjacency, area error and runtime are
 * reported in `benchmark/reports/plan-v2.md`, not asserted (no wall-clock here).
 */

const fixtures = planFixtures();
/** DS-021: the committed DS-019 report; single-floor v2 output must stay byte-identical. */
const committed = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'benchmark', 'reports', 'plan-v2.json'), 'utf8'),
) as { results: { fixture_id: string; v2: { output_hash: string } }[] };
const committedHash = new Map(committed.results.map((r) => [r.fixture_id, r.v2.output_hash]));

describe('plan generator benchmark fixtures', () => {
  it('has at least 40 labelled briefs spanning the required cases', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(40);
    expect(PLAN_FIXTURE_LABEL).toMatch(/not a measure of homeowner satisfaction/);
    expect(new Set(fixtures.map((f) => f.id)).size).toBe(fixtures.length);
    for (const b of [1, 2, 3, 4]) expect(fixtures.some((f) => f.brief.bedrooms === b)).toBe(true);
    for (const s of ['none', 'rectangle', 'l_shape', 'trapezoid', 'corner'])
      expect(fixtures.some((f) => f.shape === s)).toBe(true);
    expect(
      fixtures.filter((f) => f.shape === 'corner').every((f) => f.site!.road_edges.length === 2),
    ).toBe(true);
    for (const facing of [null, 'north', 'east', 'south', 'west'])
      expect(fixtures.some((f) => f.brief.facing === facing)).toBe(true);
    expect(fixtures.some((f) => f.brief.vastu)).toBe(true);
    expect(fixtures.some((f) => !f.brief.vastu)).toBe(true);
    for (const e of ['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'] as const)
      expect(fixtures.filter((f) => f.brief.extras.includes(e)).length).toBeGreaterThanOrEqual(2);
    for (const p of [
      'elders',
      'children',
      'work_from_home',
      'storage',
      'large_living',
      'large_bedrooms',
    ] as const)
      expect(fixtures.filter((f) => f.brief.priorities.includes(p)).length).toBeGreaterThanOrEqual(
        2,
      );
    expect(fixtures.filter((f) => f.expect_refusal).length).toBeGreaterThanOrEqual(3);
  });
});

describe('plan generator v2 hard targets (DS-019 sub-task 16)', () => {
  it.each(fixtures.map((f) => [f.id]))('%s', (id) => {
    const r = runPlanBenchmark({ only: [id] }).results[0]!;
    const v2 = r.v2;
    expect(v2.refusal_as_expected, `refusal: ${v2.refusal}`).toBe(true);
    expect(v2.deterministic).toBe(true);
    // DS-021: single-floor output is byte-identical to DS-019's committed report.
    expect(v2.output_hash).toBe(committedHash.get(id));
    if (r.expect_refusal) {
      expect(v2.variants).toBe(0);
      // v1 refuses the same briefs where it can run.
      if (r.v1.ran) expect(r.v1.refused).toBe(true);
      return;
    }
    expect(v2.variants).toBeGreaterThanOrEqual(1);
    expect(v2.valid).toBe(v2.variants);
    expect(v2.reachable).toBe(v2.variants);
    expect(v2.must_met).toBe(v2.must_of);
    expect(v2.scores.every((s) => s >= 0 && s <= 100)).toBe(true);
    if (v2.min_distance !== null) expect(v2.min_distance).toBeGreaterThanOrEqual(0.2);
  });
});

const mf = multiFloorFixtures();

describe('multi-floor benchmark fixtures (DS-021 sub-task 15)', () => {
  it('has at least 15 labelled multi-floor briefs spanning the required cases', () => {
    expect(mf.length).toBeGreaterThanOrEqual(15);
    expect(new Set(mf.map((f) => f.id)).size).toBe(mf.length);
    for (const k of [
      'g_plus_two_kitchens',
      'g_plus_one_kitchen',
      'duplex',
      'g_plus_2',
      'external',
      'elders',
      'refuse',
    ] as const)
      expect(mf.some((f) => f.kind === k)).toBe(true);
    expect(mf.filter((f) => f.expect_refusal).length).toBeGreaterThanOrEqual(2);
    expect(mf.every((f) => (f.brief.floors?.length ?? 0) >= 2)).toBe(true);
  });
});

describe('multi-floor hard targets (DS-021 sub-task 16)', () => {
  it.each(mf.map((f) => [f.id]))('%s', (id) => {
    const r = runMultiFloorBenchmark({ only: [id] }).results[0]!;
    expect(r.refusal_as_expected, `refusal: ${r.refusal}`).toBe(true);
    expect(r.deterministic).toBe(true);
    if (r.expect_refusal) {
      expect(r.variants).toBe(0);
      return;
    }
    expect(r.variants).toBeGreaterThanOrEqual(1);
    expect(r.valid).toBe(r.variants);
    expect(r.reachable).toBe(r.variants);
    expect(r.stair_valid).toBe(r.variants);
    expect(r.void_linked).toBe(r.variants);
    expect(r.exterior_stacked).toBe(r.variants);
    if (r.distinct_cores !== null) expect(r.distinct_cores).toBe(true);
    expect(r.scores.every((s) => s >= 0 && s <= 100)).toBe(true);
  });
});
