import { describe, expect, it } from 'vitest';
import type { Point } from '../../geometry';
import { createBlankPlan } from '../model';
import { rectSite } from '../site';
import { ZONES, type Zone } from './types';
import { areaCentroid, vastuArea, zoneGrid, zoneOfPoint, zoneShares } from './zones';

const square = (s = 9_000): Point[] => [
  { x: 0, y: 0 },
  { x: s, y: 0 },
  { x: s, y: s },
  { x: 0, y: s },
];
const AREA = { kind: 'plot' as const, polygon: square() };
const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** The zone of the centre of each 3 m cell of the 9 m square, row by row from the top. */
function layout(bearing: number): Zone[][] {
  const g = zoneGrid(AREA, bearing)!;
  return [1_500, 4_500, 7_500].map((y) =>
    [1_500, 4_500, 7_500].map((x) => zoneOfPoint(g, { x, y })),
  );
}

describe('BF-191 zones: a 3 by 3 grid turned to true north', () => {
  it('names the cells for 0, 90, 180 and 270 degrees', () => {
    expect(layout(0)).toEqual([
      ['nw', 'n', 'ne'],
      ['w', 'centre', 'e'],
      ['sw', 's', 'se'],
    ]);
    // North to the right of the drawing.
    expect(layout(90)).toEqual([
      ['sw', 'w', 'nw'],
      ['s', 'centre', 'n'],
      ['se', 'e', 'ne'],
    ]);
    expect(layout(180)).toEqual([
      ['se', 's', 'sw'],
      ['e', 'centre', 'w'],
      ['ne', 'n', 'nw'],
    ]);
    // North to the left of the drawing.
    expect(layout(270)).toEqual([
      ['ne', 'e', 'se'],
      ['n', 'centre', 's'],
      ['nw', 'w', 'sw'],
    ]);
  });

  it('a plot turned 30 degrees from north gives zones that follow true north', () => {
    const g = zoneGrid(AREA, 30)!;
    const n = { x: Math.sin(Math.PI / 6), y: -Math.cos(Math.PI / 6) };
    const e = { x: Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6) };
    const at = (dn: number, de: number) => ({
      x: 4_500 + n.x * dn + e.x * de,
      y: 4_500 + n.y * dn + e.y * de,
    });
    expect(zoneOfPoint(g, at(3_500, 3_500))).toBe('ne');
    expect(zoneOfPoint(g, at(3_500, -3_500))).toBe('nw');
    expect(zoneOfPoint(g, at(-3_500, 3_500))).toBe('se');
    expect(zoneOfPoint(g, at(-3_500, -3_500))).toBe('sw');
    expect(zoneOfPoint(g, at(3_500, 0))).toBe('n');
    expect(zoneOfPoint(g, at(0, 0))).toBe('centre');
    // The same point read with the sheet top as north is only east: the turn matters.
    expect(zoneOfPoint(zoneGrid(AREA, 0)!, at(3_500, 3_500))).toBe('e');
    // The box in the north-up frame is the turned square's box, split in thirds.
    const side = 9_000 * (Math.cos(Math.PI / 6) + Math.sin(Math.PI / 6));
    expect(g.e_range[1] - g.e_range[0]).toBeCloseTo(side, 6);
    expect(g.n_cuts[1] - g.n_cuts[0]).toBeCloseTo(side / 3, 6);
  });

  it('works out each share of a room, summing to 1', () => {
    const g = zoneGrid(AREA, 0)!;
    const whole = zoneShares(g, rect(6_000, 6_000, 3_000, 3_000))!;
    expect(whole.se).toBeCloseTo(1, 9);
    const half = zoneShares(g, rect(4_500, 6_000, 3_000, 3_000))!;
    expect(half.s).toBeCloseTo(0.5, 9);
    expect(half.se).toBeCloseTo(0.5, 9);
    const four = zoneShares(g, rect(1_500, 1_500, 3_000, 3_000))!;
    for (const z of ['nw', 'n', 'w', 'centre'] as const) expect(four[z]).toBeCloseTo(0.25, 9);
    for (const s of [whole, half, four])
      expect(Math.abs(ZONES.reduce((t, z) => t + s[z], 0) - 1)).toBeLessThan(0.001);
    // A room reaching past the area is still counted whole (the outer cells run on).
    const out = zoneShares(g, rect(8_000, 8_000, 3_000, 3_000))!;
    expect(out.se).toBeCloseTo(1, 9);
    // An L-shaped room: the centroid helper is the area centroid.
    const l: Point[] = [
      { x: 0, y: 0 },
      { x: 6_000, y: 0 },
      { x: 6_000, y: 3_000 },
      { x: 3_000, y: 3_000 },
      { x: 3_000, y: 6_000 },
      { x: 0, y: 6_000 },
    ];
    const c = areaCentroid(l);
    expect(c.x).toBeCloseTo(2_500, 6);
    expect(c.y).toBeCloseTo(2_500, 6);
    const ls = zoneShares(g, l)!;
    expect(ls.nw).toBeCloseTo(1 / 3, 9);
    expect(ls.n).toBeCloseTo(1 / 3, 9);
    expect(ls.w).toBeCloseTo(1 / 3, 9);
  });

  it('has no grid for an empty area or a zero-size box', () => {
    expect(zoneGrid({ kind: 'plan_box', polygon: [] }, 0)).toBeNull();
    expect(zoneGrid({ kind: 'plan_box', polygon: rect(0, 0, 0, 0) }, 0)).toBeNull();
    expect(zoneGrid({ kind: 'plan_box', polygon: rect(0, 0, 5_000, 0) }, 0)).toBeNull();
    expect(zoneShares(zoneGrid(AREA, 0)!, [])).toBeNull();
  });

  it('draws on the buildable area, else the site plot, else the plot, else the node box', () => {
    const blank = createBlankPlan('a');
    expect(vastuArea(blank)).toBeNull();
    const plot = createBlankPlan('b', { width_mm: 9_000, depth_mm: 12_000, source: 'user' });
    expect(vastuArea(plot)).toMatchObject({ kind: 'plot', polygon: rect(0, 0, 9_000, 12_000) });
    const site = { ...plot, site: rectSite(9_000, 12_000, 'user') };
    expect(vastuArea(site)?.kind).toBe('site_buildable');
  });
});
