import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  type PlanCommand,
  PlanCommandError,
  redoPlan,
  roomSides,
  runPlan,
  startPlanHistory,
  undoPlan,
  wallAngleDeg,
  wallGeoms,
} from './index';
import { centre, loop, planFrom, rotatedRect, shoelace } from './fixtures/angled-plans';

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
const L: [number, number][] = [
  [0, 0],
  [5_000, 0],
  [5_000, 2_000],
  [2_000, 2_000],
  [2_000, 5_000],
  [0, 5_000],
];
const turned = rotatedRect([1_000, 6_000], 4_200, 3_000, 30);

const plans = {
  tri: planFrom(loop(tri), [{ name: 'Triangle', at: centre(tri) }]),
  trap: planFrom(loop(trap), [{ name: 'Trapezoid', at: centre(trap) }]),
  L: planFrom(loop(L), [{ name: 'L room', at: [1_000, 1_000] }]),
  turned: planFrom(loop(turned), [{ name: 'Turned', at: centre(turned) }]),
};

const room = (p: PlanScene) => analysePlan(p).rooms[0]!;
/** Wall directions (unit vectors) by id. */
const dirs = (p: PlanScene) => new Map([...wallGeoms(p)].map(([id, g]) => [id, g.dir]));
/** The angle in degrees between two directions. */
const turn = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  (Math.acos(Math.min(1, a.x * b.x + a.y * b.y)) * 180) / Math.PI;
/** Exact area of a plan's room from its whole-millimetre nodes, in outline order. */
const nodeArea = (p: PlanScene) =>
  shoelace(room(p).polygon!.map((q) => [q.x, q.y] as [number, number]));

function edge(p: PlanScene, wall: string, delta: number) {
  return applyPlanCommand(p, {
    type: 'move_room_edge',
    id: 'room1',
    wall_id: wall,
    delta_mm: delta,
  });
}

function refusal(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(PlanCommandError);
    return (e as Error).message;
  }
  throw new Error('Expected a refusal');
}

describe('move_room_edge (DS-013 sub-task 7)', () => {
  it('stretches a side of a triangle; the other walls keep their direction', () => {
    const before = dirs(plans.tri);
    // w1 is the side along y = 0; the room lies below it, so +500 moves it up the sheet.
    const p = edge(plans.tri, 'w1', 500);
    const after = dirs(p);
    for (const id of ['w1', 'w2', 'w3'])
      expect(turn(before.get(id)!, after.get(id)!)).toBeLessThan(0.05);
    const g = room(p);
    expect(Math.min(...g.polygon!.map((q) => q.y))).toBe(-500);
    // A similar triangle, 4,000 high instead of 3,500 (rounded corners: within 0.1%).
    expect(g.area_mm2 / (shoelace(tri) * (4_000 / 3_500) ** 2)).toBeCloseTo(1, 3);
    expect(Math.abs(g.area_mm2 - nodeArea(p))).toBeLessThanOrEqual(1);
  });

  it('stretches the top of a trapezoid along its slanted legs', () => {
    const p = edge(plans.trap, 'w3', 600);
    const g = room(p);
    expect(Math.max(...g.polygon!.map((q) => q.y))).toBe(3_600);
    const before = dirs(plans.trap);
    for (const id of ['w2', 'w4'])
      expect(turn(before.get(id)!, dirs(p).get(id)!)).toBeLessThan(0.05);
  });

  it('stretches the inner side of an L', () => {
    const p = edge(plans.L, 'w3', -500);
    // The inner side moves out of the room (towards +y), so the L loses 3,000 by 500.
    expect(room(p).area_mm2).toBe(shoelace(L) - 1_500_000);
    const q = edge(plans.L, 'w3', 500);
    expect(room(q).area_mm2).toBe(shoelace(L) + 1_500_000);
  });

  it('stretches a side of a rotated rectangle, which stays a rectangle', () => {
    const p = edge(plans.turned, 'w2', 400);
    const g = room(p);
    expect(g.rectangle).toBe(true);
    // w2 is a 3,000 mm side, so the 4,200 mm sides grow to 4,600.
    expect(Math.abs(g.area_mm2 - 4_600 * 3_000)).toBeLessThan(5_000);
  });

  it('refuses each bad case with a plain reason and changes nothing', () => {
    const kinked = planFrom(
      loop([
        [0, 0],
        [5_000, 0],
        [10_000, 44],
        [10_000, 4_000],
        [0, 4_000],
      ]),
      [{ name: 'Kinked', at: [5_000, 2_000] }],
    );
    expect(refusal(() => edge(kinked, 'w1', 300))).toBe(
      'That side cannot move: the wall next to it runs the same way.',
    );
    expect(refusal(() => edge(plans.tri, 'w1', -3_600))).toBe(
      'That would fold the room over itself.',
    );
    const cut = planFrom(
      loop([
        [0, 0],
        [4_000, 0],
        [4_000, 2_850],
        [3_850, 3_000],
        [0, 3_000],
      ]),
      [{ name: 'Cut', at: [2_000, 1_500] }],
    );
    expect(refusal(() => edge(cut, 'w2', -100))).toBe(
      'That would make a wall shorter than 100 mm.',
    );
    const box = planFrom(
      loop([
        [0, 0],
        [4_000, 0],
        [4_000, 3_000],
        [0, 3_000],
      ]),
      [{ name: 'Box', at: [2_000, 1_500] }],
    );
    expect(refusal(() => edge(box, 'w2', -3_500))).toBe(
      'That would make the room under 600 mm across.',
    );
    expect(refusal(() => edge(box, 'w9', 100))).toBe('That wall is not a side of Box.');
  });
});

describe('move_room_side on move_room_edge (DS-013 sub-task 8)', () => {
  function tSplit() {
    let p = applyPlanCommand(createBlankPlan('T'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Bedroom',
      room_type: 'bedroom',
    });
    p = applyPlanCommand(p, { type: 'add_wall', a: { x: 2_000, y: 0 }, b: { x: 2_000, y: 3_000 } });
    return p;
  }

  it('gives the identical plan to move_room_edge on an axis-aligned rectangle', () => {
    const p = tSplit();
    const an = analysePlan(p);
    const left = an.rooms.find(
      (r) => r.polygon && Math.max(...r.polygon.map((q) => q.x)) <= 2_000,
    )!;
    const east = roomSides(an, left.room.id).find((s) => s.facing === 'east')!;
    for (const [side, delta] of [
      ['east', 500],
      ['east', -400],
    ] as const) {
      const a = applyPlanCommand(p, {
        type: 'move_room_side',
        id: left.room.id,
        side,
        delta_mm: delta,
      });
      const b = applyPlanCommand(p, {
        type: 'move_room_edge',
        id: left.room.id,
        wall_id: east.wall_id,
        delta_mm: delta,
      });
      expect(a).toEqual(b);
    }
  });

  it('works on a rotated rectangle by the nearest compass side', () => {
    const p = applyPlanCommand(plans.turned, {
      type: 'move_room_side',
      id: 'room1',
      side: 'east',
      delta_mm: 300,
    });
    expect(room(p).rectangle).toBe(true);
    expect(room(p).area_mm2).toBeGreaterThan(room(plans.turned).area_mm2);
  });

  it('still refuses rooms that are not rectangles', () => {
    expect(
      refusal(() =>
        applyPlanCommand(plans.L, {
          type: 'move_room_side',
          id: 'room1',
          side: 'east',
          delta_mm: 100,
        }),
      ),
    ).toBe('Only rectangular rooms can be stretched by a side for now.');
  });
});

describe('offset_room (DS-013 sub-task 9)', () => {
  it('grows and shrinks a polygon room, and undo restores it exactly', () => {
    for (const base of [plans.tri, plans.trap, plans.L]) {
      const a0 = room(base).area_mm2;
      let h = startPlanHistory(base);
      h = runPlan(h, { type: 'offset_room', id: 'room1', delta_mm: 200 });
      expect(room(h.present).area_mm2).toBeGreaterThan(a0);
      h = undoPlan(h);
      expect(h.present).toEqual(base);
      h = runPlan(h, { type: 'offset_room', id: 'room1', delta_mm: -200 });
      expect(room(h.present).area_mm2).toBeLessThan(a0);
      h = undoPlan(h);
      expect(h.present).toBe(base);
    }
  });

  it('moves every side of an L by the same distance', () => {
    const p = applyPlanCommand(plans.L, { type: 'offset_room', id: 'room1', delta_mm: 100 });
    const ps = room(p).polygon!;
    expect(Math.min(...ps.map((q) => q.x))).toBe(-100);
    expect(Math.max(...ps.map((q) => q.x))).toBe(5_100);
    // Every corner of an L moves square, so the inner corner goes to (2100, 2100).
    expect(ps.some((q) => q.x === 2_100 && q.y === 2_100)).toBe(true);
  });

  it('refuses the whole step, naming the first side and why', () => {
    expect(
      refusal(() =>
        applyPlanCommand(plans.tri, { type: 'offset_room', id: 'room1', delta_mm: -1_200 }),
      ),
    ).toMatch(
      /^(That would fold the room over itself\.|That would make the room under 600 mm across\.|Side \d would be shorter than 100 mm\.)$/,
    );
    const kinked = planFrom(
      loop([
        [0, 0],
        [5_000, 0],
        [10_000, 44],
        [10_000, 4_000],
        [0, 4_000],
      ]),
      [{ name: 'Kinked', at: [5_000, 2_000] }],
    );
    expect(
      refusal(() => applyPlanCommand(kinked, { type: 'offset_room', id: 'room1', delta_mm: 100 })),
    ).toBe('Side 1 cannot move: the wall next to it runs the same way.');
  });

  it('marks walls whose length changed as entered by the person; walls that only moved keep theirs', () => {
    let p = applyPlanCommand(plans.L, {
      type: 'set_wall_source',
      ids: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'],
      source: 'sensor',
    });
    p = edge(p, 'w3', 300);
    const src = new Map(p.walls.map((w) => [w.id, w.length.source]));
    // w3 moved square to itself (same length); w2 and w4 changed length.
    expect(src.get('w3')).toBe('sensor');
    expect(src.get('w2')).toBe('user');
    expect(src.get('w4')).toBe('user');
    expect(src.get('w1')).toBe('sensor');
  });
});

describe('set_wall_angle (DS-013 sub-task 10)', () => {
  it('turns a wall about the kept node, keeping its length and its provenance', () => {
    let p = planFrom([
      [0, 0, 3_000, 0],
      [3_000, 0, 3_000, 2_000],
    ]);
    p = applyPlanCommand(p, { type: 'set_wall_source', ids: ['w1', 'w2'], source: 'sensor' });
    const q = applyPlanCommand(p, { type: 'set_wall_angle', id: 'w1', degrees: 30, keep: 'a' });
    const g = wallGeoms(q).get('w1')!;
    expect(Math.abs(g.length_mm - 3_000)).toBeLessThanOrEqual(1);
    expect(wallAngleDeg(g)).toBeCloseTo(30, 1);
    // Up the sheet: anticlockwise on screen.
    expect(g.b.y).toBeLessThan(0);
    expect(q.walls.find((w) => w.id === 'w1')!.length).toEqual(
      p.walls.find((w) => w.id === 'w1')!.length,
    );
    // The wall that shared the moved corner changed length.
    expect(q.walls.find((w) => w.id === 'w2')!.length.source).toBe('user');
    const k = applyPlanCommand(p, { type: 'set_wall_angle', id: 'w1', degrees: 150, keep: 'b' });
    expect(wallAngleDeg(wallGeoms(k).get('w1')!)).toBeCloseTo(150, 1);
    expect(wallGeoms(k).get('w1')!.b).toEqual({ x: 3_000, y: 0 });
  });
});

describe('undo and redo of the new commands (DS-013)', () => {
  const cases: [PlanScene, PlanCommand][] = [
    [plans.trap, { type: 'move_room_edge', id: 'room1', wall_id: 'w3', delta_mm: 250 }],
    [plans.L, { type: 'offset_room', id: 'room1', delta_mm: -150 }],
    [plans.tri, { type: 'set_wall_angle', id: 'w1', degrees: 5, keep: 'a' }],
  ];
  it.each(cases)('undoes and redoes %#', (base, cmd) => {
    let h = runPlan(startPlanHistory(base), cmd);
    const done = h.present;
    expect(done).not.toEqual(base);
    h = undoPlan(h);
    expect(h.present).toBe(base);
    h = redoPlan(h);
    expect(h.present).toBe(done);
  });
});
