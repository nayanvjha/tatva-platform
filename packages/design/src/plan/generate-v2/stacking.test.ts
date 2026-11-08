import type { PlanBrief, PlanFloorBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { generatePlansMultiFloor } from './multifloor';
import { homeStacking, stackingReason, type WetPiece, wetStacking } from './stacking';

const sq = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const piece = (room: string, poly: ReturnType<typeof sq>): WetPiece => ({ room, name: room, poly });

describe('wet stacking ratio (DS-021 sub-task 7)', () => {
  it('measures overlap over upper wet area on hand-made two-floor plans', () => {
    const lower = [
      piece('bath1', sq(0, 0, 2_000, 2_000)),
      piece('kitchen', sq(4_000, 0, 7_000, 3_000)),
    ];
    // Fully over the lower bathroom.
    expect(wetStacking([piece('u1', sq(0, 0, 2_000, 2_000))], lower).ratio).toBe(1);
    // Half over it.
    expect(wetStacking([piece('u1', sq(1_000, 0, 3_000, 2_000))], lower).ratio).toBeCloseTo(0.5, 6);
    // Nowhere near a wet room.
    expect(wetStacking([piece('u1', sq(0, 5_000, 2_000, 7_000))], lower).ratio).toBe(0);
    // Two upper rooms: one over the kitchen (3 m² of 4 m²... here fully), one half over the bath.
    const two = wetStacking(
      [piece('u1', sq(4_000, 0, 6_000, 2_000)), piece('u2', sq(1_000, 0, 3_000, 2_000))],
      lower,
    );
    expect(two.ratio).toBeCloseTo(0.75, 6);
    expect(two.rooms.map((r) => [r.room, Math.round(r.share * 100)])).toEqual([
      ['u1', 100],
      ['u2', 50],
    ]);
    expect(wetStacking([], lower).ratio).toBeNull();
  });

  it('joins floors by area and words the reason', () => {
    const a = wetStacking(
      [piece('u1', sq(0, 0, 2_000, 2_000))],
      [piece('l', sq(0, 0, 2_000, 2_000))],
    );
    const b = wetStacking(
      [piece('u2', sq(0, 0, 2_000, 2_000))],
      [piece('l', sq(5_000, 0, 6_000, 1_000))],
    );
    const home = homeStacking([a, b]);
    expect(home.ratio).toBeCloseTo(0.5, 6);
    expect(stackingReason(home)!.tone).toBe('bad');
    expect(stackingReason(homeStacking([a, a]))!.text).toMatch(
      /^Both upper wet rooms sit over wet rooms below: shorter pipes/,
    );
    expect(stackingReason(homeStacking([a]))!.text).toMatch(
      /^The upper wet room sits over a wet room below/,
    );
    expect(stackingReason(homeStacking([]))).toBeNull();
  });
});

const base: PlanBrief = {
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 15_000,
  facing: null,
  bedrooms: 4,
  bathrooms: 4,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
};
const fl = (b: number, t: number, k: PlanFloorBrief['kitchen']): PlanFloorBrief => ({
  bedrooms: b,
  bathrooms: t,
  kitchen: k,
  extras: [],
});

describe('the stacking bias', () => {
  const briefs: PlanBrief[] = [
    { ...base, kind: 'duplex', floors: [fl(1, 1, 'closed'), fl(3, 2, 'none')] },
    { ...base, kind: 'g_plus', floors: [fl(2, 2, 'closed'), fl(2, 2, 'closed')] },
    {
      ...base,
      plot_width_mm: 10_000,
      plot_depth_mm: 16_000,
      floors: [fl(2, 2, 'closed'), fl(2, 2, 'none'), fl(2, 2, 'none')],
    },
  ];
  it('improves stacking against an unbiased run on the same seed', () => {
    let better = 0;
    let biasedSum = 0;
    let plainSum = 0;
    for (const brief of briefs) {
      const biased = generatePlansMultiFloor({ brief, site: null });
      const plain = generatePlansMultiFloor({ brief, site: null }, undefined, { stacking: false });
      if (!biased.ok || !plain.ok) throw new Error('refused');
      expect(biased.seed).toBe(plain.seed);
      const mean = (r: typeof biased) =>
        r.variants.reduce((s, v) => s + (v.metrics.wet_stacking_ratio ?? 1), 0) / r.variants.length;
      biasedSum += mean(biased);
      plainSum += mean(plain);
      if (mean(biased) > mean(plain) + 1e-9) better++;
    }
    expect(biasedSum).toBeGreaterThan(plainSum);
    expect(better).toBeGreaterThanOrEqual(1);
  });
});
