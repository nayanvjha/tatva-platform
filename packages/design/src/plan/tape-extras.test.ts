import { PlanRoom, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  CEILING_MAX_MM,
  CEILING_MIN_MM,
  createBlankPlan,
  PlanCommandError,
} from './index';
import {
  clearBetweenWalls,
  roomCeilingHeight,
  runningDimensionLines,
  runningDimensions,
  shapeAreaMm2,
  wallUnderPoint,
  weakestWallState,
} from './view3d-extras';

/** G-22 gaps: the tape measure extras and the room ceiling height command. */
const box = () =>
  applyPlanCommand(createBlankPlan('Box'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4000,
    h_mm: 3000,
    name: 'Hall',
    room_type: 'living',
  });

describe('clear distance between two walls', () => {
  it('measures face to face between parallel walls: centre lines less half of each thickness', () => {
    const p = box();
    const an = analysePlan(p);
    const ws = [...an.walls.values()];
    const t = ws[0]!.wall.thickness_mm;
    // Left wall (x = 0) and right wall (x = 4000), picked on their faces.
    const r = clearBetweenWalls(an, { x: t / 2, y: 1500 }, { x: 4000 - t / 2, y: 1200 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.centre_mm).toBe(4000);
    expect(r.clear_mm).toBe(4000 - t);
    expect(Math.abs(r.b.x - r.a.x)).toBeCloseTo(4000 - t, 6);
    expect(r.a.y).toBeCloseTo(r.b.y, 6);
  });

  it('says why when the walls are not parallel, the same wall or no wall at all', () => {
    const an = analysePlan(box());
    expect(clearBetweenWalls(an, { x: 0, y: 1500 }, { x: 2000, y: 0 })).toEqual({
      ok: false,
      reason: 'not_parallel',
    });
    expect(clearBetweenWalls(an, { x: 0, y: 500 }, { x: 0, y: 2500 })).toEqual({
      ok: false,
      reason: 'same_wall',
    });
    expect(clearBetweenWalls(an, { x: 2000, y: 1500 }, { x: 0, y: 1500 })).toEqual({
      ok: false,
      reason: 'no_wall',
    });
  });

  it('refuses walls that do not run side by side', () => {
    let p = applyPlanCommand(createBlankPlan('Offset'), {
      type: 'add_wall',
      a: { x: 0, y: 0 },
      b: { x: 2000, y: 0 },
    });
    p = applyPlanCommand(p, { type: 'add_wall', a: { x: 3000, y: 2000 }, b: { x: 5000, y: 2000 } });
    const an = analysePlan(p);
    expect(clearBetweenWalls(an, { x: 1000, y: 0 }, { x: 4000, y: 2000 })).toEqual({
      ok: false,
      reason: 'no_overlap',
    });
    expect(wallUnderPoint(an, { x: 1000, y: 1000 })).toBeNull();
  });
});

describe('area of a drawn shape', () => {
  it('closes the shape back to the first point, with or without a repeated last point', () => {
    const sq = [
      { x: 0, y: 0 },
      { x: 3000, y: 0 },
      { x: 3000, y: 2000 },
      { x: 0, y: 2000 },
    ];
    expect(shapeAreaMm2(sq)).toBe(6_000_000);
    expect(shapeAreaMm2([...sq, { x: 20, y: -10 }])).toBe(6_000_000);
    expect(shapeAreaMm2([...sq].reverse())).toBe(6_000_000);
    // An L shape: 3 m by 2 m less a 1 m by 1 m corner.
    expect(
      shapeAreaMm2([
        { x: 0, y: 0 },
        { x: 3000, y: 0 },
        { x: 3000, y: 1000 },
        { x: 2000, y: 1000 },
        { x: 2000, y: 2000 },
        { x: 0, y: 2000 },
      ]),
    ).toBe(5_000_000);
  });

  it('has no area for two points or points in a line', () => {
    expect(
      shapeAreaMm2([
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
      ]),
    ).toBeNull();
    expect(
      shapeAreaMm2([
        { x: 0, y: 0 },
        { x: 1000, y: 0 },
        { x: 2000, y: 0 },
      ]),
    ).toBeNull();
  });

  it('reads the weakest wall state for the precision words', () => {
    const p = box();
    expect(weakestWallState(analysePlan(p))).toBe('estimated');
    const sure = {
      ...p,
      walls: p.walls.map((w) => ({
        ...w,
        length: { ...w.length, source: 'site_verified' as const },
      })),
    };
    expect(weakestWallState(analysePlan(sure))).toBe('site_verified');
    expect(weakestWallState(analysePlan(createBlankPlan('Empty')))).toBe('estimated');
  });
});

describe('running dimension lines', () => {
  it('places each line its offset to the left of a to b and names the wall', () => {
    const an = analysePlan(box());
    const dims = runningDimensions(an);
    const lines = runningDimensionLines(an);
    expect(lines).toHaveLength(dims.length);
    for (const l of lines) {
      const off = Math.hypot(l.la.x - l.a.x, l.la.y - l.a.y);
      expect(off).toBeCloseTo(l.offset, 6);
      if (l.kind === 'wall') expect(an.walls.has(l.wall_id!)).toBe(true);
    }
  });
});

describe('room ceiling height (update_room)', () => {
  it('sets, clears and keeps the plan valid', () => {
    const p = box();
    const id = p.rooms[0]!.id;
    const set = applyPlanCommand(p, { type: 'update_room', id, ceiling_height_mm: 2745.4 });
    expect(set.rooms[0]!.ceiling_height_mm).toBe(2745);
    expect(roomCeilingHeight(set, id)).toBe(2745);
    expect(PlanScene.safeParse(set).success).toBe(true);
    const cleared = applyPlanCommand(set, { type: 'update_room', id, ceiling_height_mm: null });
    expect('ceiling_height_mm' in cleared.rooms[0]!).toBe(false);
    expect(roomCeilingHeight(cleared, id)).toBe(p.wall_height.value_mm);
    // Leaving it out keeps the room's own height.
    expect(
      applyPlanCommand(set, { type: 'update_room', id, name: 'Lounge' }).rooms[0]!
        .ceiling_height_mm,
    ).toBe(2745);
  });

  it('refuses heights outside the contract bounds, which match the schema', () => {
    const p = box();
    const id = p.rooms[0]!.id;
    expect(() =>
      applyPlanCommand(p, { type: 'update_room', id, ceiling_height_mm: CEILING_MIN_MM - 1 }),
    ).toThrow(PlanCommandError);
    expect(() =>
      applyPlanCommand(p, { type: 'update_room', id, ceiling_height_mm: CEILING_MAX_MM + 1 }),
    ).toThrow(PlanCommandError);
    expect(() =>
      applyPlanCommand(p, { type: 'update_room', id, ceiling_height_mm: Number.NaN }),
    ).toThrow(PlanCommandError);
    const room = p.rooms[0]!;
    expect(PlanRoom.safeParse({ ...room, ceiling_height_mm: CEILING_MIN_MM }).success).toBe(true);
    expect(PlanRoom.safeParse({ ...room, ceiling_height_mm: CEILING_MAX_MM }).success).toBe(true);
    expect(PlanRoom.safeParse({ ...room, ceiling_height_mm: CEILING_MIN_MM - 1 }).success).toBe(
      false,
    );
    expect(PlanRoom.safeParse({ ...room, ceiling_height_mm: CEILING_MAX_MM + 1 }).success).toBe(
      false,
    );
  });
});
