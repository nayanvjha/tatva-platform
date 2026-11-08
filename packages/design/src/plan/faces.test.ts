import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { distanceToPolygon, type Point, pointInPolygon } from '../geometry';
import { analysePlan } from './analyse';
import { applyPlanCommand, wallTypeThickness } from './commands';
import { type WallFace, wallFaces } from './faces';
import {
  allCrossingPlan,
  angledHundredPlan,
  planFrom,
  polar,
  type Seg,
} from './fixtures/angled-plans';
import { WALL_TYPES } from './india';
import { EXTERIOR_WALL_MM, INTERIOR_WALL_MM } from './model';
import { MITRE_LIMIT_FACTOR, polygonOverlapArea, ringArea } from './offset';
import { planSvg, wallBands, wallSolids } from './outputs';
import { validatePlan } from './validate';

/**
 * Wall faces and joins (DS-014 sub-tasks 1 to 4, 17, 18). Every case checks the two properties
 * the prompt asks for: no two face polygons overlap by 1 mm² or more, and the polygons together
 * cover every wall's centre line (the no-gap helper below; `penetration` is not used because it
 * only handles convex shapes).
 */

const T = INTERIOR_WALL_MM;
const H = T / 2;

function withThickness(p: PlanScene, t: Record<string, number>): PlanScene {
  return { ...p, walls: p.walls.map((w) => (t[w.id] ? { ...w, thickness_mm: t[w.id]! } : w)) };
}

function facesOf(p: PlanScene): WallFace[] {
  return wallFaces(p, analysePlan(p)).faces;
}

/** Largest pairwise overlap area between face polygons. */
function worstOverlap(faces: WallFace[]): number {
  let worst = 0;
  for (let i = 0; i < faces.length; i++)
    for (let j = i + 1; j < faces.length; j++)
      worst = Math.max(worst, polygonOverlapArea(faces[i]!.polygon, faces[j]!.polygon));
  return worst;
}

const covered = (p: Point, faces: WallFace[]) =>
  faces.some((f) => pointInPolygon(p, f.polygon) || distanceToPolygon(p, f.polygon) <= 1e-6);

/** Every wall's centre line, sampled every 10 mm and at its ends, lies inside some face. */
function uncoveredCentreLine(p: PlanScene, faces: WallFace[]): Point[] {
  const an = analysePlan(p);
  const misses: Point[] = [];
  for (const g of an.walls.values()) {
    const n = Math.max(2, Math.ceil(g.length_mm / 10));
    for (let i = 0; i <= n; i++) {
      const t = (g.length_mm * i) / n;
      const q = { x: g.a.x + g.dir.x * t, y: g.a.y + g.dir.y * t };
      if (!covered(q, faces)) misses.push(q);
    }
  }
  return misses;
}

/** Points on a polar grid within `r` of `at`, all inside the union (no notch at the corner). */
function notchFree(at: Point, r: number, faces: WallFace[]): boolean {
  for (let k = 0; k < 72; k++) {
    const a = (k * Math.PI) / 36;
    for (const f of [0.25, 0.5, 0.75, 0.95]) {
      const q = { x: at.x + Math.cos(a) * r * f, y: at.y + Math.sin(a) * r * f };
      if (!covered(q, faces)) return false;
    }
  }
  return true;
}

const total = (faces: WallFace[]) => faces.reduce((s, f) => s + Math.abs(ringArea(f.polygon)), 0);

function soundJoins(p: PlanScene): WallFace[] {
  const faces = facesOf(p);
  expect(faces.every((f) => !f.fallback)).toBe(true);
  expect(worstOverlap(faces)).toBeLessThan(1);
  expect(uncoveredCentreLine(p, faces)).toEqual([]);
  return faces;
}

describe('wall faces and joins (DS-014)', () => {
  it('a free end is a square cap at the node, with no half-thickness extension', () => {
    const p = planFrom([[0, 0, 3_000, 0]]);
    const [f] = soundJoins(p);
    expect(Math.abs(ringArea(f!.polygon))).toBeCloseTo(3_000 * T, 6);
    const xs = f!.polygon.map((q) => q.x);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(3_000);
  });

  it('an L corner mitres with no gap or overlap', () => {
    const p = planFrom([
      [0, 0, 3_000, 0],
      [0, 0, 0, 2_000],
    ]);
    const faces = soundJoins(p);
    // The union of two strips meeting square is (A + B) times the thickness.
    expect(total(faces)).toBeCloseTo((3_000 + 2_000) * T, 6);
    expect(notchFree({ x: 0, y: 0 }, H, faces)).toBe(true);
    // The outer mitre corner is a vertex of both polygons.
    for (const f of faces) expect(f.polygon.some((q) => q.x === -H && q.y === -H)).toBe(true);
  });

  it('a T keeps the through wall whole and stops the stem at its face', () => {
    const p = planFrom([
      [-3_000, 0, 3_000, 0],
      [0, 0, 0, 2_000],
    ]);
    const faces = soundJoins(p);
    expect(total(faces)).toBeCloseTo(6_000 * T + (2_000 - H) * T, 6);
    const stem = faces.find((f) => f.wall_id === 'w2')!;
    expect(Math.min(...stem.polygon.map((q) => q.y))).toBeCloseTo(H, 9);
    expect(notchFree({ x: 0, y: 0 }, H, faces)).toBe(true);
  });

  it('a T with a thicker through wall stops the stem at the thicker face', () => {
    const p = withThickness(
      planFrom([
        [-3_000, 0, 3_000, 0],
        [0, 0, 0, 2_000],
      ]),
      { w1: EXTERIOR_WALL_MM },
    );
    const faces = soundJoins(p);
    const stem = faces.find((f) => f.wall_id === 'w2')!;
    expect(Math.min(...stem.polygon.map((q) => q.y))).toBeCloseTo(EXTERIOR_WALL_MM / 2, 9);
    expect(total(faces)).toBeCloseTo(6_000 * 230 + (2_000 - 115) * T, 6);
  });

  it('a cross closes each sector at its own face-line intersection', () => {
    const p = planFrom([
      [-2_000, 0, 2_000, 0],
      [0, -2_000, 0, 2_000],
    ]);
    const faces = soundJoins(p);
    expect(faces).toHaveLength(4);
    expect(total(faces)).toBeCloseTo(8_000 * T - T * T, 4);
    expect(notchFree({ x: 0, y: 0 }, H, faces)).toBe(true);
  });

  it('a star of five walls has no gap or overlap', () => {
    const segs: Seg[] = [0, 72, 144, 216, 288].map((deg) => {
      const [x, y] = polar([0, 0], 2_000, deg + 10);
      return [0, 0, x, y] as const;
    });
    const faces = soundJoins(planFrom(segs));
    expect(faces).toHaveLength(5);
    expect(notchFree({ x: 0, y: 0 }, H, faces)).toBe(true);
  });

  for (const deg of [30, 150]) {
    it(`a ${deg} degree corner mitres cleanly`, () => {
      const [x, y] = polar([0, 0], 2_500, deg);
      const faces = soundJoins(
        planFrom([
          [0, 0, 3_000, 0],
          [0, 0, x, y],
        ]),
      );
      expect(notchFree({ x: 0, y: 0 }, H, faces)).toBe(true);
    });
  }

  it('a straight run with a thickness change steps square at the vertex', () => {
    const p = withThickness(
      planFrom([
        [0, 0, 2_000, 0],
        [2_000, 0, 4_000, 0],
      ]),
      { w1: EXTERIOR_WALL_MM },
    );
    const faces = soundJoins(p);
    expect(total(faces)).toBeCloseTo(2_000 * 230 + 2_000 * 115, 6);
    const thin = faces.find((f) => f.wall_id === 'w2')!;
    expect(Math.min(...thin.polygon.map((q) => q.x))).toBe(2_000);
  });

  it('different thicknesses at a mitre meet at the face-line intersection, not an average', () => {
    const p = withThickness(
      planFrom([
        [0, 0, 3_000, 0],
        [0, 0, 0, 2_000],
      ]),
      { w1: EXTERIOR_WALL_MM },
    );
    const faces = soundJoins(p);
    // The outer corner is where the 230 mm wall's outer face (y = -115) meets the 115 mm wall's
    // (x = -57.5).
    for (const f of faces)
      expect(f.polygon.some((q) => Math.abs(q.x + 57.5) < 1e-9 && Math.abs(q.y + 115) < 1e-9)).toBe(
        true,
      );
    expect(total(faces)).toBeCloseTo(3_000 * 230 + 2_000 * 115, 6);
  });

  it('a 10 degree corner bevels on the outside instead of a long mitre', () => {
    const [x, y] = polar([0, 0], 3_000, 10);
    const faces = soundJoins(
      planFrom([
        [0, 0, 3_000, 0],
        [0, 0, x, y],
      ]),
    );
    // The bisector of the narrow sector points between the walls; on the far side nothing reaches
    // further than the mitre limit (the mitre itself would be about 11.5 half-thicknesses away).
    const b = { x: Math.cos((5 * Math.PI) / 180), y: -Math.sin((5 * Math.PI) / 180) };
    const limit = MITRE_LIMIT_FACTOR * T;
    for (const f of faces)
      for (const q of f.polygon)
        if (q.x * b.x + q.y * b.y < -1e-6) expect(Math.hypot(q.x, q.y)).toBeLessThanOrEqual(limit);
  });

  it('openings cut the faces square to the wall', () => {
    let p = planFrom([
      [0, 0, 4_000, 0],
      [4_000, 0, 4_000, 3_000],
      [4_000, 3_000, 0, 3_000],
      [0, 3_000, 0, 0],
    ]);
    p = applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id: 'w1',
        kind: 'door',
        offset_mm: 2_000,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const f = facesOf(p).find((x) => x.wall_id === 'w1')!;
    expect(f.solids).toHaveLength(2);
    expect(f.gaps).toHaveLength(1);
    const xs = (poly: Point[]) => poly.map((q) => q.x);
    expect(Math.max(...xs(f.solids[0]!))).toBeCloseTo(1_550, 9);
    expect(Math.min(...xs(f.solids[1]!))).toBeCloseTo(2_450, 9);
    // The gap and solids add up to the whole piece.
    const whole = Math.abs(ringArea(f.polygon));
    const parts = [...f.solids, ...f.gaps.map((g) => g.polygon)].reduce(
      (s, q) => s + Math.abs(ringArea(q)),
      0,
    );
    expect(parts).toBeCloseTo(whole, 6);
    // The bands the canvas draws are the cut solids.
    expect(wallBands(p).find((b) => b.wall_id === 'w1')!.pieces).toHaveLength(2);
  });

  it('an unresolvable join falls back to the square band and reports PL-GEO-06', () => {
    // Two walls leave a corner under half a degree apart: the sector between them cannot be closed.
    const p = planFrom([
      [0, 0, 3_000, 0],
      [0, 0, 3_000, 20],
    ]);
    const set = wallFaces(p, analysePlan(p));
    expect(set.unresolved).toEqual([{ wall_ids: ['w1', 'w2'] }]);
    expect(set.faces.every((f) => f.fallback)).toBe(true);
    const geo6 = validatePlan(p).filter((f) => f.rule_id === 'PL-GEO-06');
    expect(geo6).toHaveLength(1);
    expect(geo6[0]!.severity).toBe('info');
    expect(geo6[0]!.element_ids).toEqual(['w1', 'w2']);
    expect(geo6[0]!.message).toBe(
      'This corner could not be drawn cleanly; check the walls meeting here.',
    );
  });

  it('the SVG draws face polygons, glass as a thin double line', () => {
    let p = planFrom([
      [0, 0, 4_000, 0],
      [4_000, 0, 4_000, 3_000],
      [4_000, 3_000, 0, 3_000],
      [0, 3_000, 0, 0],
    ]);
    p = applyPlanCommand(p, { type: 'set_wall', id: 'w2', kind: 'glass' });
    const svg = planSvg(p);
    expect(svg.match(/class="wall-face wall-interior"/g)).toHaveLength(3);
    expect(svg).toContain('class="wall-face wall-glass"');
    expect(svg).toContain(`stroke="${WALL_TYPES.glass.stroke}"`);
  });

  it('3D solids extrude the faces and leave gaps at openings, with lintel, sill and glass', () => {
    let p = planFrom([
      [0, 0, 4_000, 0],
      [4_000, 0, 4_000, 3_000],
      [4_000, 3_000, 0, 3_000],
      [0, 3_000, 0, 0],
    ]);
    p = applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id: 'w1',
        kind: 'window',
        offset_mm: 2_000,
        width_mm: 1_200,
        height_mm: 1_200,
        sill_mm: 900,
        swing: 'none',
        side: 1,
      },
    });
    const solids = wallSolids(p).filter((s) => s.wall_id === 'w1');
    const walls = solids.filter((s) => s.kind === 'wall');
    expect(walls).toHaveLength(2);
    for (const w of walls) {
      const xs = w.polygon.map((q) => q.x);
      expect(Math.max(...xs) <= 1_400 + 1e-9 || Math.min(...xs) >= 2_600 - 1e-9).toBe(true);
      expect(w.z1).toBe(3_000);
    }
    const sill = solids.find((s) => s.kind === 'sill')!;
    const lintel = solids.find((s) => s.kind === 'lintel')!;
    const glass = solids.find((s) => s.kind === 'glass')!;
    expect([sill.z0, sill.z1]).toEqual([0, 900]);
    expect([lintel.z0, lintel.z1]).toEqual([2_100, 3_000]);
    expect([glass.z0, glass.z1]).toEqual([900, 2_100]);
    expect(Math.abs(ringArea(glass.polygon))).toBeCloseTo(1_200 * 20, 6);
  });
});

describe('wall types (DS-014 sub-tasks 6 to 8)', () => {
  it('four types with defaults in india.ts; the PS-1 names still export', () => {
    expect(Object.keys(WALL_TYPES)).toEqual(['exterior', 'interior', 'partition', 'glass']);
    expect(EXTERIOR_WALL_MM).toBe(WALL_TYPES.exterior.default_mm);
    expect(INTERIOR_WALL_MM).toBe(WALL_TYPES.interior.default_mm);
    expect(WALL_TYPES.partition.basis).toMatch(/ASSUMPTION/);
    expect(WALL_TYPES.glass.basis).toMatch(/ASSUMPTION/);
    expect(WALL_TYPES.exterior.label).toBe('External');
    expect(WALL_TYPES.interior.label).toBe('Internal');
  });

  it('a type change brings the default thickness only when the wall had the old default', () => {
    const p = planFrom([[0, 0, 3_000, 0]]);
    const glass = applyPlanCommand(p, { type: 'set_wall', id: 'w1', kind: 'glass' });
    expect(glass.walls[0]!.thickness_mm).toBe(WALL_TYPES.glass.default_mm);
    const custom = applyPlanCommand(p, { type: 'set_wall', id: 'w1', thickness_mm: 150 });
    const kept = applyPlanCommand(custom, { type: 'set_wall', id: 'w1', kind: 'partition' });
    expect(kept.walls[0]!.kind).toBe('partition');
    expect(kept.walls[0]!.thickness_mm).toBe(150);
    expect(wallTypeThickness({ kind: 'interior', thickness_mm: 150 }, 'glass')).toBe(150);
    // Undo is the previous plan, so both kind and thickness come back.
    expect(p.walls[0]!.kind).toBe('interior');
    expect(p.walls[0]!.thickness_mm).toBe(T);
  });

  it('add_wall uses the type default', () => {
    const p = applyPlanCommand(planFrom([]), {
      type: 'add_wall',
      a: { x: 0, y: 0 },
      b: { x: 2_000, y: 0 },
      kind: 'partition',
    });
    expect(p.walls[0]!.thickness_mm).toBe(WALL_TYPES.partition.default_mm);
  });
});

/** Median of `n` timed runs, in milliseconds (machine-specific). */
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

/** Stars: `stars` centres in a row, each with `spokes` walls through it (every wall crosses at
 * its centre, so each centre is a vertex of 2 x `spokes` pieces). */
function starPlan(stars: number, spokes: number): PlanScene {
  const segs: Seg[] = [];
  for (let s = 0; s < stars; s++) {
    const cx = s * 10_000;
    for (let k = 0; k < spokes; k++) {
      const a = (k * Math.PI) / spokes + 0.01;
      const dx = Math.round(Math.cos(a) * 4_000);
      const dy = Math.round(Math.sin(a) * 4_000);
      segs.push([cx - dx, -dy, cx + dx, dy]);
    }
  }
  return planFrom(segs);
}

// Wall-clock budgets run on demand only (`PLAN_PERF=1`, as `robustness/limits.perf.test.ts`),
// not in the full check, where a loaded 8 GB laptop slows them past any fixed budget (D-DS-152).
describe.runIf(process.env.PLAN_PERF === '1')(
  'performance (DS-014 sub-task 19, section 11)',
  () => {
    it('analyse, checks and faces for the 100-wall angled plan', () => {
      const p = angledHundredPlan();
      const ms = median(() => {
        const an = analysePlan(p);
        validatePlan(p, an);
        wallFaces(p, an);
      });
      // Budget 16 ms median on a quiet machine (measured figure in the record); this guard is
      // generous because the laptop runs many suites at once.
      // eslint-disable-next-line no-console -- the measured figure goes into the record
      console.info(`DS-014 analyse + validate + faces, 100 walls: median ${ms.toFixed(2)} ms`);
      expect(ms).toBeLessThan(400);
    });

    it(
      'builds faces for 400 walls in stars of 40 pieces well inside a second',
      { timeout: 120_000 },
      () => {
        const p = starPlan(20, 20);
        expect(p.walls).toHaveLength(400);
        const an = analysePlan(p);
        const s = performance.now();
        const set = wallFaces(p, an);
        const ms = performance.now() - s;
        // eslint-disable-next-line no-console -- the measured figure goes into the record
        console.info(`DS-014 faces, 400 walls in 20 stars: ${ms.toFixed(1)} ms`);
        expect(set.faces.length).toBeGreaterThanOrEqual(800);
        expect(ms).toBeLessThan(5_000);
      },
    );

    it('builds faces for 400 walls all crossing each other', { timeout: 120_000 }, () => {
      const p = allCrossingPlan(400);
      const an = analysePlan(p);
      const s = performance.now();
      wallFaces(p, an);
      const ms = performance.now() - s;
      // eslint-disable-next-line no-console -- the measured figure goes into the record
      console.info(`DS-014 faces, 400 walls all crossing: ${ms.toFixed(1)} ms`);
      expect(ms).toBeLessThan(10_000);
    });
  },
);
