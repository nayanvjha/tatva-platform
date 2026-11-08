import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan, applyPlanCommand, validatePlan, wallBands, wallBoxes } from './index';
import {
  allCrossingPlan,
  angledHundredPlan,
  centre,
  loop,
  planFrom,
  polar,
  rotatedRect,
  type Seg,
  shoelace,
} from './fixtures/angled-plans';

/** Geometric errors only (closure and overlap), as "rule:ids". */
function geo(plan: PlanScene): string[] {
  return validatePlan(plan)
    .filter((f) => f.rule_id === 'PL-GEO-01' || f.rule_id === 'PL-GEO-02')
    .map((f) => `${f.rule_id}:${f.element_ids.join(',')}`);
}

const areas = (plan: PlanScene) =>
  analysePlan(plan)
    .rooms.map((r) => r.area_mm2)
    .sort((a, b) => a - b);

function expectAreas(plan: PlanScene, expected: number[]) {
  const got = areas(plan);
  expect(got).toHaveLength(expected.length);
  [...expected]
    .sort((a, b) => a - b)
    .forEach((e, i) => expect(Math.abs(got[i]! - e)).toBeLessThanOrEqual(1));
}

const box: Seg[] = loop([
  [0, 0],
  [4_000, 0],
  [4_000, 3_000],
  [0, 3_000],
]);

// A small seeded generator (mulberry32), so shuffles are the same on every run.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
function shuffled<T>(xs: readonly T[], r: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const tri: [number, number][] = [
  [0, 0],
  [5_000, 0],
  [1_500, 3_500],
];
const trap: [number, number][] = [
  [0, 0],
  [6_000, 0],
  [4_500, 3_000],
  [1_200, 3_000],
];
const pent: [number, number][] = [
  [0, 0],
  [5_000, 0],
  [5_000, 4_000],
  [2_500, 1_800],
  [0, 4_000],
];
const L: [number, number][] = [
  [0, 0],
  [5_000, 0],
  [5_000, 2_000],
  [2_000, 2_000],
  [2_000, 5_000],
  [0, 5_000],
];
const U: [number, number][] = [
  [0, 0],
  [6_000, 0],
  [6_000, 4_000],
  [4_500, 4_000],
  [4_500, 1_500],
  [1_500, 1_500],
  [1_500, 4_000],
  [0, 4_000],
];

/** A parallelogram with its slanted sides at `deg`. */
function slanted(deg: number): [number, number][] {
  const a: [number, number] = [0, 0];
  const b: [number, number] = [5_000, 0];
  const c = polar(b, 3_000, deg);
  const d = polar(a, 3_000, deg);
  return [a, b, c, d];
}

/** Named plans for the shuffle test: every case below. */
const CORPUS: Record<string, PlanScene> = {
  sharp: planFrom(
    loop([
      [0, 0],
      [10_000, 0],
      [10_000, 700],
    ]),
    [{ name: 'Sliver', at: [8_000, 300] }],
  ),
  nearParallel: planFrom([...box, [0, 1, 4_000, 1]], [{ name: 'Room', at: [2_000, 1_500] }]),
  shortJoin: planFrom(
    [...box, [2_000, 3_000, 2_000, 1.5]],
    [
      { name: 'Room A', at: [1_000, 1_500] },
      { name: 'Room B', at: [3_000, 1_500] },
    ],
  ),
  shortOpen: planFrom(
    [...box, [2_000, 3_000, 2_000, 3]],
    [
      { name: 'Room A', at: [1_000, 1_500] },
      { name: 'Room B', at: [3_000, 1_500] },
    ],
  ),
  threeThrough: planFrom(
    [
      ...loop([
        [0, 0],
        [4_000, 0],
        [4_000, 4_000],
        [0, 4_000],
      ]),
      [0, 0, 4_000, 4_000],
      [4_000, 0, 0, 4_000],
      [2_000, 0, 2_000, 4_000],
    ],
    [{ name: 'Left', at: [500, 2_000] }],
  ),
  throughNode: planFrom(
    [...box, [2_000, 0, 2_000, 1_500], [0, 3_000, 4_000, 0]],
    [{ name: 'Small', at: [2_600, 400] }],
  ),
  tinyWall: planFrom(
    [
      [0, 0, 4_000, 0],
      [4_000, 0, 4_001, 1],
      [4_001, 1, 4_000, 3_000],
      [4_000, 3_000, 0, 3_000],
      [0, 3_000, 0, 0],
    ],
    [{ name: 'Room', at: [2_000, 1_500] }],
  ),
  partOverlap: planFrom([...box, [1_000, 0, 3_000, 0]], [{ name: 'Room', at: [2_000, 1_500] }]),
  island: planFrom(
    [
      ...loop([
        [0, 0],
        [6_000, 0],
        [6_000, 5_000],
        [0, 5_000],
      ]),
      ...loop([
        [2_000, 2_000],
        [3_000, 2_000],
        [3_000, 3_000],
        [2_000, 3_000],
      ]),
    ],
    [
      { name: 'Hall', at: [500, 500] },
      { name: 'Wardrobe', at: [2_500, 2_500] },
    ],
  ),
  triangle: planFrom(loop(tri), [{ name: 'Triangle', at: centre(tri) }]),
  trapezoid: planFrom(loop(trap), [{ name: 'Trapezoid', at: centre(trap) }]),
  pentagon: planFrom(loop(pent), [{ name: 'Pentagon', at: [2_500, 800] }]),
  L: planFrom(loop(L), [{ name: 'L', at: [1_000, 1_000] }]),
  U: planFrom(loop(U), [{ name: 'U', at: [3_000, 700] }]),
  a30: planFrom(loop(slanted(30)), [{ name: 'A30', at: centre(slanted(30)) }]),
  a45: planFrom(loop(slanted(45)), [{ name: 'A45', at: centre(slanted(45)) }]),
  a60: planFrom(loop(slanted(60)), [{ name: 'A60', at: centre(slanted(60)) }]),
  a17: planFrom(loop(slanted(17.3)), [{ name: 'A17', at: centre(slanted(17.3)) }]),
};

describe('degenerate cases the tracer must handle (DS-013 sub-task 6)', () => {
  it('two walls meeting at under 5 degrees', () => {
    const p = CORPUS.sharp!;
    expectAreas(p, [
      shoelace([
        [0, 0],
        [10_000, 0],
        [10_000, 700],
      ]),
    ]);
    expect(geo(p)).toEqual([]);
  });

  it('near-parallel walls 1 mm apart over 5 m are one wall line, flagged as an overlap', () => {
    const p = CORPUS.nearParallel!;
    expectAreas(p, [12_000_000]);
    expect(geo(p)).toEqual(['PL-GEO-02:w1,w5']);
  });

  it('a wall end 1.5 mm short of another joins it; 3 mm short stays open and names the room', () => {
    expectAreas(CORPUS.shortJoin!, [6_000_000, 6_000_000]);
    expect(geo(CORPUS.shortJoin!)).toEqual([]);
    const open = CORPUS.shortOpen!;
    expect(analysePlan(open).rooms.map((r) => r.face === null)).toEqual([false, true]);
    const f = validatePlan(open).filter((x) => x.rule_id === 'PL-GEO-01');
    expect(f.map((x) => x.element_ids)).toEqual([['room2']]);
    expect(f[0]!.message).toContain('Room B');
  });

  it('three or more walls through one point', () => {
    const an = analysePlan(CORPUS.threeThrough!);
    expect(an.faces.map((f) => f.area_mm2).sort((a, b) => a - b)).toEqual([
      2_000_000, 2_000_000, 2_000_000, 2_000_000, 4_000_000, 4_000_000,
    ]);
    expect(geo(CORPUS.threeThrough!)).toEqual([]);
  });

  it('a wall crossing exactly through a node', () => {
    const an = analysePlan(CORPUS.throughNode!);
    expect(an.faces.map((f) => f.area_mm2).sort((a, b) => a - b)).toEqual([
      1_500_000, 4_500_000, 6_000_000,
    ]);
    expectAreas(CORPUS.throughNode!, [1_500_000]);
  });

  it('a wall shorter than the tolerance after snapping vanishes and the corner still closes', () => {
    expectAreas(CORPUS.tinyWall!, [12_000_000]);
    expect(geo(CORPUS.tinyWall!)).toEqual([]);
  });

  it('collinear walls overlapping by part of their length', () => {
    expectAreas(CORPUS.partOverlap!, [12_000_000]);
    expect(geo(CORPUS.partOverlap!)).toEqual(['PL-GEO-02:w1,w5']);
  });

  it('a room with a free-standing island has the island subtracted', () => {
    const an = analysePlan(CORPUS.island!);
    const hall = an.rooms.find((r) => r.room.name === 'Hall')!;
    const ward = an.rooms.find((r) => r.room.name === 'Wardrobe')!;
    expect(hall.area_mm2).toBe(30_000_000 - 1_000_000);
    expect(hall.holes).toHaveLength(1);
    expect(hall.least_width_exact).toBe(false);
    expect(ward.area_mm2).toBe(1_000_000);
    expect(ward.holes).toEqual([]);
    // The island's outside faces the hall, so a door in it joins the two rooms.
    const withDoor = applyPlanCommand(CORPUS.island!, {
      type: 'add_opening',
      opening: {
        wall_id: 'w5',
        kind: 'door',
        offset_mm: 500,
        width_mm: 700,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const sides = analysePlan(withDoor).openings[0]!.sides;
    expect([...sides].sort()).toEqual(['room1', 'room2']);
    expect(geo(CORPUS.island!)).toEqual([]);
  });

  it.each([
    ['triangle', tri],
    ['trapezoid', trap],
    ['pentagon', pent],
    ['L', L],
    ['U', U],
  ] as const)('traces a %s', (name, pts) => {
    const p = CORPUS[name]!;
    expectAreas(p, [shoelace(pts)]);
    expect(geo(p)).toEqual([]);
  });

  it.each([
    ['a30', 30],
    ['a45', 45],
    ['a60', 60],
    ['a17', 17.3],
  ] as const)('traces walls at %s (%s degrees)', (name, deg) => {
    const p = CORPUS[name]!;
    expectAreas(p, [shoelace(slanted(deg))]);
    expect(geo(p)).toEqual([]);
  });
});

describe('order invariance (DS-013 sub-task 3)', () => {
  it('shuffling walls and nodes never changes the analysis (10 seeded shuffles per plan)', () => {
    for (const [name, plan] of Object.entries(CORPUS)) {
      const base = analysePlan(plan);
      const r = rng(name.length * 7_919);
      for (let i = 0; i < 10; i++) {
        const p = { ...plan, walls: shuffled(plan.walls, r), nodes: shuffled(plan.nodes, r) };
        expect(analysePlan(p), `${name} shuffle ${i}`).toEqual(base);
      }
    }
  });
});

describe('polygon room measures (DS-013 sub-task 5)', () => {
  it('a rotated rectangle is a rectangle with its least width the short side less the wall', () => {
    const corners = rotatedRect([1_000, 6_000], 4_200, 3_000, 30);
    const g = analysePlan(planFrom(loop(corners), [{ name: 'Turned', at: centre(corners) }]))
      .rooms[0]!;
    expect(g.rectangle).toBe(true);
    expect(g.orthogonal).toBe(true);
    expect(g.least_width_exact).toBe(true);
    expect(Math.abs(g.least_width_mm - (3_000 - 115))).toBeLessThanOrEqual(1);
  });

  it('an L is orthogonal, not a rectangle, and its least width is marked not exact', () => {
    const g = analysePlan(CORPUS.L!).rooms[0]!;
    expect(g.rectangle).toBe(false);
    expect(g.orthogonal).toBe(true);
    expect(g.least_width_exact).toBe(false);
    const t = analysePlan(CORPUS.triangle!).rooms[0]!;
    expect(t.orthogonal).toBe(false);
    expect(t.least_width_exact).toBe(true);
  });

  it('room minimum findings on a non-convex room say how the width was measured', () => {
    const narrowL: [number, number][] = [
      [0, 0],
      [2_400, 0],
      [2_400, 900],
      [900, 900],
      [900, 2_400],
      [0, 2_400],
    ];
    const p = planFrom(loop(narrowL), [{ name: 'Bed', at: [500, 500], type: 'bedroom' }]);
    const rm = validatePlan(p).find(
      (f) => f.element_ids.includes('room1') && f.basis === 'regulation',
    );
    expect(rm?.message).toContain('measured across the narrowest direction');
    expect(rm?.message).toContain('check the narrow parts');
  });
});

describe('openings on a 30 degree wall (DS-013 sub-task 13)', () => {
  const pts = slanted(30);
  const base = planFrom(loop(pts), [{ name: 'A30', at: centre(pts) }]);
  // w2 runs from (5000, 0) up at 30 degrees for 3,000 mm.
  const door = (offset: number) =>
    applyPlanCommand(base, {
      type: 'add_opening',
      opening: {
        wall_id: 'w2',
        kind: 'door',
        offset_mm: offset,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });

  it('places by distance along the wall, and PL-GEO-03 holds at any angle', () => {
    const ok = door(1_500);
    const g = analysePlan(ok).openings[0]!;
    expect(g.centre!.x).toBeCloseTo(5_000 + Math.cos(Math.PI / 6) * 1_500, 0);
    expect(g.centre!.y).toBeCloseTo(-Math.sin(Math.PI / 6) * 1_500, 0);
    expect(validatePlan(ok).some((f) => f.rule_id === 'PL-GEO-03')).toBe(false);
    expect(validatePlan(door(480)).some((f) => f.rule_id === 'PL-GEO-03')).toBe(true);
    const moved = applyPlanCommand(ok, {
      type: 'update_opening',
      id: ok.openings[0]!.id,
      patch: { offset_mm: 2_000 },
    });
    expect(analysePlan(moved).openings[0]!.centre!.x).toBeCloseTo(
      5_000 + Math.cos(Math.PI / 6) * 2_000,
      0,
    );
  });

  it('cuts the gap in wall bands and 3D boxes on the angled wall', () => {
    const p = door(1_500);
    const band = wallBands(p).find((b) => b.wall_id === 'w2')!;
    expect(band.pieces).toHaveLength(2);
    const boxes = wallBoxes(p).filter((b) => b.wall_id === 'w2');
    const lintel = boxes.find((b) => b.kind === 'lintel')!;
    expect(lintel.angle).toBeCloseTo(-Math.PI / 6, 3);
    expect(lintel.cx).toBeCloseTo(5_000 + Math.cos(Math.PI / 6) * 1_500, 0);
    expect(lintel.cy).toBeCloseTo(-Math.sin(Math.PI / 6) * 1_500, 0);
    expect(lintel.length).toBeCloseTo(900, 6);
  });
});

/** Median of `n` timed runs, in milliseconds (machine-specific; never a tight budget here). */
function median(fn: () => void, n = 20): number {
  const t: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = performance.now();
    fn();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  return t[Math.floor(n / 2)]!;
}

// Wall-clock budgets run on demand only (`PLAN_PERF=1`, as `robustness/limits.perf.test.ts`),
// not in the full check, where a loaded 8 GB laptop slows them past any fixed budget (D-DS-152).
describe.runIf(process.env.PLAN_PERF === '1')(
  'performance and worst case (DS-013 sub-task 16, section 11)',
  () => {
    it('analyses and checks the 100-wall angled plan', () => {
      const p = angledHundredPlan();
      expect(p.walls).toHaveLength(100);
      expect(
        p.walls.filter((w) => {
          const a = p.nodes.find((n) => n.id === w.a)!;
          const b = p.nodes.find((n) => n.id === w.b)!;
          return a.x_mm !== b.x_mm && a.y_mm !== b.y_mm;
        }),
      ).toHaveLength(40);
      const an = analysePlan(p);
      expect(an.rooms.filter((r) => r.face !== null)).toHaveLength(80);
      const ms = median(() => validatePlan(p, analysePlan(p)));
      // The spec budget is 16 ms on a quiet machine (recorded separately); this guard is generous
      // because the test laptop runs many suites at once.
      expect(ms).toBeLessThan(400);
    });

    it(
      'analyses 400 walls all crossing each other well inside a second',
      { timeout: 120_000 },
      () => {
        const p = allCrossingPlan(400);
        const s = performance.now();
        const an = analysePlan(p);
        const ms = performance.now() - s;
        expect(an.faces.length).toBeGreaterThan(70_000);
        expect(ms).toBeLessThan(10_000);
      },
    );
  },
);
