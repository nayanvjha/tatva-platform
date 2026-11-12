import { describe, expect, it } from 'vitest';
import { multiFloorFixtures, runMultiFloorBenchmark } from './index';

/**
 * DS-021 sub-task 16: the multi-floor hard targets, split from `benchmark.test.ts` (D-DS-153) so the
 * two benchmark files run in separate workers instead of one 87 s file.
 */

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
