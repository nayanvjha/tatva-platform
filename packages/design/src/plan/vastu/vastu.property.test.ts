import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Point } from '../../geometry';
import { vastuPlan } from './__fixtures__/plans';
import { evaluateVastu } from './evaluate';
import { ZONES } from './types';
import { areaCentroid, zoneGrid, zoneOfPoint, zoneShares } from './zones';

/** BF-191 properties of the zone grid and the evaluation (fast-check). */

const RUNS = Number(process.env.PLAN_FUZZ_RUNS ?? 200);

/** Turns a point clockwise on the sheet (x right, y down) about the origin. */
const turn = (p: Point, deg: number): Point => {
  const r = (deg * Math.PI) / 180;
  return {
    x: p.x * Math.cos(r) - p.y * Math.sin(r),
    y: p.x * Math.sin(r) + p.y * Math.cos(r),
  };
};

const rectArb = fc
  .record({
    x: fc.integer({ min: -2_000, max: 12_000 }),
    y: fc.integer({ min: -2_000, max: 12_000 }),
    w: fc.integer({ min: 600, max: 8_000 }),
    h: fc.integer({ min: 600, max: 8_000 }),
  })
  .map(({ x, y, w, h }) => [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ]);

const areaArb = fc
  .record({
    w: fc.integer({ min: 3_000, max: 30_000 }),
    d: fc.integer({ min: 3_000, max: 30_000 }),
  })
  .map(({ w, d }) => ({
    kind: 'plot' as const,
    polygon: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ],
  }));

const bearingArb = fc.double({ min: 0, max: 359.999, noNaN: true });

describe('BF-191 Vastu properties', () => {
  it('the shares of a room sum to 1 (within 0.001)', () => {
    fc.assert(
      fc.property(areaArb, bearingArb, rectArb, (area, bearing, room) => {
        const g = zoneGrid(area, bearing)!;
        const s = zoneShares(g, room)!;
        const sum = ZONES.reduce((t, z) => t + s[z], 0);
        expect(Math.abs(sum - 1)).toBeLessThan(0.001);
        for (const z of ZONES) expect(s[z]).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: RUNS },
    );
  });

  it('turning the plan and the bearing together gives the same zones', () => {
    fc.assert(
      fc.property(
        areaArb,
        bearingArb,
        rectArb,
        fc.double({ min: 0, max: 359.999, noNaN: true }),
        (area, bearing, room, theta) => {
          const g = zoneGrid(area, bearing)!;
          const turned = zoneGrid(
            { ...area, polygon: area.polygon.map((p) => turn(p, theta)) },
            (bearing + theta) % 360,
          )!;
          const roomT = room.map((p) => turn(p, theta));
          const c = areaCentroid(room);
          // Skip centroids within a millimetre of a cut line, where rounding may pick either side.
          const ev = c.x * g.e.x + c.y * g.e.y;
          const nv = c.x * g.n.x + c.y * g.n.y;
          const near = [...g.e_cuts.map((x) => ev - x), ...g.n_cuts.map((x) => nv - x)].some(
            (d) => Math.abs(d) < 1,
          );
          if (!near) expect(zoneOfPoint(turned, areaCentroid(roomT))).toBe(zoneOfPoint(g, c));
          const a = zoneShares(g, room)!;
          const b = zoneShares(turned, roomT)!;
          for (const z of ZONES) expect(b[z]).toBeCloseTo(a[z], 6);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('same input, same report', () => {
    const cells = ['nw', 'n', 'ne', 'w', 'centre', 'e', 'sw', 's', 'se'] as const;
    fc.assert(
      fc.property(
        fc.constantFrom(...cells),
        fc.constantFrom(...cells),
        fc.constantFrom('north', 'east', 'south', 'west', null),
        fc.option(bearingArb, { nil: null }),
        (k, p, facing, b) => {
          const at = (cell: string) => ({
            x: { w: 0, nw: 0, sw: 0, n: 3_000, s: 3_000, centre: 3_000 }[cell] ?? 6_000,
            y: { n: 0, nw: 0, ne: 0, w: 3_000, e: 3_000, centre: 3_000 }[cell] ?? 6_000,
          });
          const make = () =>
            vastuPlan(
              [
                { name: 'Kitchen', type: 'kitchen', ...at(k), w: 3_000, h: 3_000 },
                ...(k === p
                  ? []
                  : [{ name: 'Pooja', type: 'pooja' as const, ...at(p), w: 3_000, h: 3_000 }]),
              ],
              {
                facing,
                north: b === null ? null : { bearing_deg: b, source: 'user', note: null },
              },
            );
          const one = evaluateVastu(make(), { vastu_mode: 'follow' });
          const two = evaluateVastu(make(), { vastu_mode: 'follow' });
          expect(JSON.stringify(two)).toBe(JSON.stringify(one));
        },
      ),
      { numRuns: Math.min(RUNS, 60) },
    );
  });
});
