import { describe, expect, it } from 'vitest';
import type { Point } from '../geometry';
import { pointAtLengthAndAngle, type SnapInput, snapPlanPoint, typedCorner } from './snap';
import { analysePlan } from './analyse';
import { loop, planFrom, polar } from './fixtures/angled-plans';

/** A 6 by 4 m box with a wall at 30 degrees inside it (w5, from (1000, 3000)). */
const tip = polar([1_000, 3_000], 3_000, 30);
const plan = planFrom([
  ...loop([
    [0, 0],
    [6_000, 0],
    [6_000, 4_000],
    [0, 4_000],
  ]),
  [1_000, 3_000, tip[0], tip[1]],
]);
const an = analysePlan(plan);

function snap(p: Point, from: Point | null, extra: Partial<SnapInput> = {}) {
  return snapPlanPoint({
    p,
    from,
    nodes: plan.nodes,
    walls: an.walls.values(),
    gridMm: 100,
    angleStepDeg: 45,
    tolMm: 60,
    ...extra,
  });
}

describe('snapPlanPoint order (DS-013 sub-task 11)', () => {
  it('1. an existing corner first', () => {
    const r = snap({ x: 6_030, y: 20 }, { x: 3_000, y: 2_000 });
    expect(r).toMatchObject({ point: { x: 6_000, y: 0 }, kind: 'node', label: 'corner' });
  });

  it('2. where the drawing line meets a wall (the angle step and a wall)', () => {
    // Straight down from (3000, 2000): the vertical line meets the bottom wall at (3000, 4000).
    const r = snap({ x: 3_020, y: 3_970 }, { x: 3_000, y: 2_000 });
    expect(r).toMatchObject({
      point: { x: 3_000, y: 4_000 },
      kind: 'intersection',
      label: 'on wall w3',
    });
  });

  it('2. where a 45 degree line meets the angled wall', () => {
    const from = { x: 3_500, y: 3_500 };
    const r = snap({ x: 2_290, y: 2_270 }, from);
    expect(r.kind).toBe('intersection');
    expect(r.label).toBe('on wall w5');
    // On the 45 degree line from `from`, and on the 30 degree wall.
    expect(Math.abs(r.point.x - from.x - (r.point.y - from.y))).toBeLessThanOrEqual(1);
    const g = an.walls.get('w5')!;
    const off = (r.point.x - g.a.x) * g.dir.y - (r.point.y - g.a.y) * g.dir.x;
    expect(Math.abs(off)).toBeLessThanOrEqual(1);
  });

  it('3. a point on an angled wall at any angle (the PS-1 square-only rule is gone)', () => {
    const g = an.walls.get('w5')!;
    const on = { x: g.a.x + g.dir.x * 1_500, y: g.a.y + g.dir.y * 1_500 };
    // From a corner at an awkward angle, off every step.
    const r = snap({ x: on.x + 20, y: on.y + 25 }, { x: 5_200, y: 3_900 });
    expect(r.kind).toBe('on_wall');
    expect(r.label).toBe('on wall w5');
    const off = (r.point.x - g.a.x) * g.dir.y - (r.point.y - g.a.y) * g.dir.x;
    expect(Math.abs(off)).toBeLessThanOrEqual(1);
    // And as a first corner.
    expect(snap({ x: on.x + 20, y: on.y + 25 }, null).kind).toBe('on_wall');
  });

  it('4. parallel and perpendicular to an existing wall within 3 degrees, labelled', () => {
    const from = { x: 2_500, y: 2_500 };
    // 2,000 mm at 31.5 degrees: within 3 degrees of the 30 degree wall w5.
    const r = snap(polarPt(from, 2_000, 31.5), from);
    expect(r).toMatchObject({ kind: 'parallel', label: 'parallel to wall w5', wall_id: 'w5' });
    expect(r.angle_deg).toBeCloseTo(30, 0);
    expect(Math.hypot(r.point.x - from.x, r.point.y - from.y)).toBeCloseTo(2_000, -1);
    const s = snap(polarPt(from, 1_500, 121), from);
    expect(s).toMatchObject({ kind: 'perpendicular', label: 'perpendicular to wall w5' });
    expect(s.angle_deg).toBeCloseTo(120, 0);
  });

  it('5. the angle step from the last corner: 15, 45, 90 and off', () => {
    const from = { x: 3_000, y: 1_500 };
    const p = polarPt(from, 1_000, 64);
    expect(snap(p, from, { angleStepDeg: 15 })).toMatchObject({ kind: 'angle' });
    expect(snap(p, from, { angleStepDeg: 15 }).angle_deg).toBeCloseTo(60, 0);
    expect(snap(p, from, { angleStepDeg: 45 }).kind).toBe('none');
    const q = polarPt(from, 1_000, 85);
    expect(snap(q, from, { angleStepDeg: 90 }).angle_deg).toBeCloseTo(90, 6);
    expect(snap(q, from, { angleStepDeg: null }).kind).toBe('none');
  });

  it('6. the grid for a first corner, the raw point off every step', () => {
    expect(snap({ x: 2_430, y: 1_260 }, null)).toMatchObject({
      point: { x: 2_400, y: 1_300 },
      kind: 'grid',
    });
    expect(
      snap({ x: 2_430, y: 1_260 }, { x: 4_000, y: 2_000 }, { angleStepDeg: null }),
    ).toMatchObject({
      point: { x: 2_430, y: 1_260 },
      kind: 'none',
    });
  });

  it('Alt (or snapping off) turns every rule off', () => {
    expect(snap({ x: 6_030.4, y: 20.2 }, null, { alt: true })).toMatchObject({
      point: { x: 6_030, y: 20 },
      kind: 'none',
      label: null,
    });
    expect(snap({ x: 6_030, y: 20 }, null, { snapOn: false }).kind).toBe('none');
  });

  it('uses the look-ups when given and gives the same answer', () => {
    const lookups = {
      nearestNode: () => null,
      wallsNear: () => an.walls.values(),
    };
    expect(snap({ x: 3_020, y: 3_970 }, { x: 3_000, y: 2_000 }, { lookups })).toEqual(
      snap({ x: 3_020, y: 3_970 }, { x: 3_000, y: 2_000 }),
    );
  });
});

describe('typed length and angle (DS-013 sub-task 12)', () => {
  it('places 3.6 m at 30 degrees, up the sheet to the right', () => {
    expect(pointAtLengthAndAngle({ x: 0, y: 0 }, 3_600, 30)).toEqual({ x: 3_118, y: -1_800 });
    expect(pointAtLengthAndAngle({ x: 100, y: 100 }, 2_000, 90)).toEqual({ x: 100, y: -1_900 });
    expect(pointAtLengthAndAngle({ x: 100, y: 100 }, 2_000, 180)).toEqual({ x: -1_900, y: 100 });
  });
});

function polarPt(from: Point, len: number, deg: number): Point {
  const r = (deg * Math.PI) / 180;
  return { x: from.x + Math.cos(r) * len, y: from.y - Math.sin(r) * len };
}

describe('typed chains without drift (W1.04)', () => {
  const exactChain = (start: Point, steps: readonly [number, number][]) => {
    let p = start;
    for (const [len, deg] of steps) p = polarPt(p, len, deg);
    return p;
  };

  it('a 3600 mm wall typed at 30 degrees measures 3600 mm (AC-03)', () => {
    const c = typedCorner({ x: 0, y: 0 }, 3_600, 30);
    expect(c.point).toEqual({ x: 3_118, y: -1_800 });
    expect(Math.round(Math.hypot(c.point.x, c.point.y))).toBe(3_600);
  });

  it('ends a chain of five typed angled walls within 1 mm of the exact end (AC-04)', () => {
    const steps: [number, number][] = [
      [3_600, 30],
      [2_750, 115],
      [4_125, 200],
      [1_333, 287],
      [2_999, 341],
    ];
    let from: Point = { x: 0, y: 0 };
    let exact: Point = from;
    for (const [len, deg] of steps) {
      const c = typedCorner(from, len, deg, exact);
      // Each wall reads the length typed.
      expect(Math.round(Math.hypot(c.point.x - from.x, c.point.y - from.y))).toBe(len);
      from = c.point;
      exact = c.exact;
    }
    const want = exactChain({ x: 0, y: 0 }, steps);
    expect(Math.hypot(from.x - want.x, from.y - want.y)).toBeLessThan(1);
    expect(Number.isInteger(from.x) && Number.isInteger(from.y)).toBe(true);
  });

  it('keeps every corner within 1 mm of exact over a sweep of lengths and angles', () => {
    let worstEnd = 0;
    let lengthMisses = 0;
    for (let deg = 1; deg < 360; deg += 7) {
      let from: Point = { x: 123, y: -45 };
      let exact: Point = from;
      const steps: [number, number][] = [];
      for (let i = 0; i < 5; i++) {
        const len = 1_000 + ((deg * 37 + i * 911) % 4_000);
        const d = (deg + i * 53) % 360;
        steps.push([len, d]);
        const c = typedCorner(from, len, d, exact);
        expect(Math.hypot(c.point.x - c.exact.x, c.point.y - c.exact.y)).toBeLessThanOrEqual(1);
        if (Math.round(Math.hypot(c.point.x - from.x, c.point.y - from.y)) !== len) lengthMisses++;
        from = c.point;
        exact = c.exact;
      }
      const want = exactChain({ x: 123, y: -45 }, steps);
      worstEnd = Math.max(worstEnd, Math.hypot(from.x - want.x, from.y - want.y));
    }
    expect(worstEnd).toBeLessThan(1);
    // A whole-mm point that reads the typed length exists almost always; record the rare miss.
    expect(lengthMisses).toBeLessThanOrEqual(5);
  });

  it('keeps pure axes exact and starts afresh without an exact point', () => {
    expect(typedCorner({ x: 5, y: 5 }, 1_000, 0)).toEqual({
      point: { x: 1_005, y: 5 },
      exact: { x: 1_005, y: 5 },
    });
    expect(typedCorner({ x: 5, y: 5 }, 1_000, 270).point).toEqual({ x: 5, y: 1_005 });
  });
});
