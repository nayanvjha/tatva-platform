import type { PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { distanceToPolygon, type Point } from '../geometry';
import { buildHouse } from './__fixtures__/lock-plans';
import { analysePlan, interiorPoint } from './analyse';
import { twoFloorsWithStair } from './fixtures/two-floor';
import { gridPlan } from './fixtures/large-plans';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import { focusLevel } from './levels';
import { fcOptions } from './robustness/arbitraries';
import { freeWalkStart, resolveWalkStep, WALK_RADIUS_MM, walkObstacles } from './walk';

/**
 * BF-101 property (section 15): on the fixture plans (a hand-built house, the generator's
 * designs, a 50-wall grid and both floors of the two-floor plan with its stair), a walker starting
 * at a free point in a room and taking a random sequence of steps (each up to 1.5 m in any
 * direction) never has its circle overlapping an obstacle. Overlap is measured independently of
 * the helper, with `distanceToPolygon`. Default 200 runs, seed 1010 (`PLAN_FUZZ_RUNS`,
 * `PLAN_FUZZ_SEED` raise or change them).
 */

const WALK_PROPERTY_SEED = 1010;
const WALK_PROPERTY_RUNS = 200;

const generated = (() => {
  const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 2 });
  if (!res.ok) throw new Error(`The brief did not generate: ${res.reason}`);
  return res.variants.map((v) => v.scene);
})();

interface Floor {
  plan: PlanScene;
  obstacles: ReturnType<typeof walkObstacles>;
  starts: Point[];
}

const floorsOf = (doc: PlanScene): Floor[] =>
  doc.levels.map((l) => {
    const plan = focusLevel(doc, l.id);
    const an = analysePlan(plan);
    const obstacles = walkObstacles(plan, an, { doc, levelId: l.id });
    const starts = an.rooms
      .filter((r) => r.polygon)
      .map((r) => freeWalkStart(obstacles, interiorPoint(r.polygon!)));
    return { plan, obstacles, starts };
  });

const FLOORS: readonly Floor[] = [
  buildHouse(),
  ...generated,
  gridPlan(50),
  twoFloorsWithStair(),
].flatMap(floorsOf);

const clear = (f: Floor, p: Point) =>
  f.obstacles.every((o) => distanceToPolygon(p, o) >= WALK_RADIUS_MM - 1e-6);

describe('walk collision property (BF-101)', () => {
  it('every fixture floor has free starting points', () => {
    expect(FLOORS.length).toBeGreaterThan(5);
    for (const f of FLOORS) expect(f.starts.some((s) => clear(f, s))).toBe(true);
  });

  it(`random steps never overlap an obstacle (${WALK_PROPERTY_RUNS} runs, seed ${WALK_PROPERTY_SEED})`, () => {
    fc.assert(
      fc.property(
        fc.nat(),
        fc.nat(),
        fc.array(
          fc.record({
            angle: fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }),
            dist: fc.double({ min: 0, max: 1_500, noNaN: true }),
          }),
          { minLength: 1, maxLength: 40 },
        ),
        (fi, si, steps) => {
          const f = FLOORS[fi % FLOORS.length]!;
          const starts = f.starts.filter((s) => clear(f, s));
          let p = starts[si % starts.length]!;
          for (const s of steps) {
            const to = { x: p.x + s.dist * Math.cos(s.angle), y: p.y + s.dist * Math.sin(s.angle) };
            p = resolveWalkStep(f.obstacles, p, to);
            expect(clear(f, p)).toBe(true);
          }
        },
      ),
      fcOptions(WALK_PROPERTY_SEED, WALK_PROPERTY_RUNS),
    );
  });
});
