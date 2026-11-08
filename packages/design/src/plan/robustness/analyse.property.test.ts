import type { PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { analysePlan, type PlanAnalysis } from '../analyse';
import { validatePlan } from '../validate';
import {
  anyPlanArb,
  anyPlanWithOpeningsArb,
  failWith,
  fcOptions,
  gridLines,
  gridPlanOf,
  gridSpec,
  polygonPlanOf,
  polygonSpec,
} from './arbitraries';
import {
  checkEdgeFaces,
  checkEuler,
  checkFaceAreas,
  checkRoomsSimple,
  findingSet,
  ringArea,
  roomAreas,
  rotatePlan90,
  shuffled,
  translatePlan,
} from './invariants';
import { itKnownBug } from './known-bugs';

/**
 * DS-016 properties 3.1 to 3.7 of `analysePlan`, on seeded random plans (grids, perturbed
 * polygons, angled wall sets, near-degenerate sets, with and without openings). Fixed seeds and
 * run counts keep the default run the same every time; `PLAN_FUZZ_RUNS` raises them locally.
 */

const RUNS = 100;

describe('analysePlan properties (DS-016)', () => {
  it('3.1 is deterministic: two runs give deep-equal results', () => {
    fc.assert(
      fc.property(anyPlanWithOpeningsArb, ({ plan }) => {
        expect(analysePlan(plan)).toEqual(analysePlan(plan));
      }),
      fcOptions(1601, RUNS),
    );
  });

  /** 3.2: the same plan with its arrays shuffled; returns the two analyses and finding sets. */
  const shuffledPair = (plan: PlanScene, seed: number) => {
    const mixed = {
      ...plan,
      walls: shuffled(plan.walls, seed + 1),
      nodes: shuffled(plan.nodes, seed + 2),
      openings: shuffled(plan.openings, seed + 3),
      rooms: shuffled(plan.rooms, seed + 4),
    };
    const a = analysePlan(plan);
    const b = analysePlan(mixed);
    return { a, b, fa: findingSet(validatePlan(plan, a)), fb: findingSet(validatePlan(mixed, b)) };
  };

  it('3.2 is order-invariant: shuffled walls, nodes, openings and rooms give the same faces, areas and closed rooms', () => {
    fc.assert(
      fc.property(anyPlanWithOpeningsArb, fc.nat(), ({ plan }, seed) => {
        const { a, b } = shuffledPair(plan, seed);
        const areas = (an: PlanAnalysis) =>
          an.faces.map((f) => Math.round(f.area_mm2)).sort((p, q) => p - q);
        const claimed = (an: PlanAnalysis) =>
          an.rooms
            .filter((g) => g.face !== null)
            .map((g) => Math.round(g.area_mm2))
            .sort((p, q) => p - q);
        if (JSON.stringify(areas(a)) !== JSON.stringify(areas(b)))
          failWith('Shuffling the arrays changed the face areas.', plan, {
            seed,
            a: areas(a),
            b: areas(b),
          });
        if (JSON.stringify(claimed(a)) !== JSON.stringify(claimed(b)))
          failWith('Shuffling the arrays changed the areas that have a room.', plan, { seed });
        // A room closed in both keeps its area. Which of two labels in one area gets it is BUG-03.
        const ra = roomAreas(a);
        const rb = roomAreas(b);
        for (const id of Object.keys(ra)) {
          const x = ra[id] ?? null;
          const y = rb[id] ?? null;
          if (x !== null && y !== null && Math.abs(x - y) > 1)
            failWith(`Shuffling the arrays changed room ${id} from ${x} to ${y} mm².`, plan, {
              seed,
            });
        }
      }),
      fcOptions(1602, RUNS),
    );
  });

  itKnownBug('BUG-03', '3.2 is order-invariant: shuffled arrays give the same rooms by id', () => {
    fc.assert(
      fc.property(anyPlanWithOpeningsArb, fc.nat(), ({ plan }, seed) => {
        const { a, b } = shuffledPair(plan, seed);
        expect(roomAreas(b)).toEqual(roomAreas(a));
      }),
      fcOptions(1602, RUNS),
    );
  });

  itKnownBug('BUG-01', '3.2 is order-invariant: shuffled arrays give the same finding set', () => {
    fc.assert(
      fc.property(anyPlanWithOpeningsArb, fc.nat(), ({ plan }, seed) => {
        const { fa, fb } = shuffledPair(plan, seed);
        if (JSON.stringify(fa) !== JSON.stringify(fb))
          failWith('Shuffling the arrays changed the findings.', plan, { seed, fa, fb });
      }),
      fcOptions(1602, RUNS),
    );
  });

  it('3.3 is invariant under integer translation and a quarter turn (areas and room counts)', () => {
    fc.assert(
      fc.property(
        anyPlanArb,
        fc.integer({ min: -50_000, max: 50_000 }),
        fc.integer({ min: -50_000, max: 50_000 }),
        ({ plan }, dx, dy) => {
          const base = analysePlan(plan);
          const sortedAreas = (an: typeof base) =>
            an.faces.map((f) => Math.round(f.area_mm2)).sort((p, q) => p - q);
          for (const [what, moved] of [
            ['moved', translatePlan(plan, dx, dy)],
            ['turned', rotatePlan90(plan)],
          ] as const) {
            const an = analysePlan(moved);
            const closed = (x: typeof base) => x.rooms.filter((g) => g.face !== null).length;
            if (closed(an) !== closed(base))
              failWith(
                `The ${what} plan has ${closed(an)} closed rooms, not ${closed(base)}.`,
                plan,
                { dx, dy },
              );
            const fa = sortedAreas(base);
            const fb = sortedAreas(an);
            if (fa.length !== fb.length || fa.some((v, i) => Math.abs(v - fb[i]!) > 1))
              failWith(
                `The ${what} plan has face areas ${fb.join(', ')}, not ${fa.join(', ')}.`,
                plan,
                { dx, dy },
              );
            const ra = roomAreas(base);
            const rb = roomAreas(an);
            for (const id of Object.keys(ra))
              if (Math.abs((ra[id] ?? 0) - (rb[id] ?? 0)) > 1)
                failWith(`The ${what} plan gives room ${id} ${rb[id]} mm², not ${ra[id]}.`, plan, {
                  dx,
                  dy,
                });
          }
        },
      ),
      fcOptions(1603, RUNS),
    );
  });

  it('3.4 gives every bounded face a positive area, and each wall group its outline area', () => {
    fc.assert(
      fc.property(anyPlanArb, ({ plan }) => {
        const bad = checkFaceAreas(analysePlan(plan));
        if (bad) failWith(bad, plan);
      }),
      fcOptions(1604, RUNS),
    );
  });

  it('3.5 passes the Euler check: vertices - edges + bounded faces = connected groups', () => {
    fc.assert(
      fc.property(anyPlanArb, ({ plan }) => {
        const bad = checkEuler(analysePlan(plan));
        if (bad) failWith(bad, plan);
      }),
      fcOptions(1605, RUNS),
    );
  });

  it('3.6 gives every live edge two face entries (a face index or -1)', () => {
    fc.assert(
      fc.property(anyPlanArb, ({ plan }) => {
        const bad = checkEdgeFaces(analysePlan(plan));
        if (bad) failWith(bad, plan);
      }),
      fcOptions(1606, RUNS),
    );
  });

  it('3.7 never gives a room outline that crosses itself', () => {
    fc.assert(
      fc.property(anyPlanArb, ({ plan }) => {
        const bad = checkRoomsSimple(analysePlan(plan));
        if (bad) failWith(bad, plan);
      }),
      fcOptions(1607, RUNS),
    );
  });

  it('finds exactly one room per grid cell, of area width times height', () => {
    fc.assert(
      fc.property(gridSpec, (spec) => {
        const plan = gridPlanOf(spec);
        const an = analysePlan(plan);
        const { xs, ys } = gridLines(spec);
        const want: number[] = [];
        for (let j = 0; j + 1 < ys.length; j++)
          for (let i = 0; i + 1 < xs.length; i++)
            want.push((xs[i + 1]! - xs[i]!) * (ys[j + 1]! - ys[j]!));
        expect(an.faces).toHaveLength(want.length);
        expect(an.rooms.map((g) => g.area_mm2)).toEqual(want);
      }),
      fcOptions(1608, RUNS),
    );
  });

  it('gives a perturbed polygon its shoelace area', () => {
    fc.assert(
      fc.property(polygonSpec, (spec) => {
        const plan = polygonPlanOf(spec);
        const an = analysePlan(plan);
        const want = ringArea(spec.corners.map(([x, y]) => ({ x, y })));
        expect(an.faces).toHaveLength(1);
        expect(Math.abs(an.faces[0]!.area_mm2 - want)).toBeLessThanOrEqual(1);
      }),
      fcOptions(1609, RUNS),
    );
  });
});
