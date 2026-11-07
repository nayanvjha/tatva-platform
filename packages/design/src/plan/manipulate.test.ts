import type { PlanOpening, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { pointInPolygon } from '../geometry';
import {
  amendPlan,
  analysePlan,
  applyPlanCommand,
  createBlankPlan,
  gridPlan,
  type PlanCommand,
  PlanCommandError,
  planIds,
  pointAt,
  runPlan,
  startPlanHistory,
  tracedSource,
  UNSCALED_TRACED_NOTE,
  undoPlan,
  validatePlan,
} from './index';

const rect = (p: PlanScene, x: number, name: string, w = 3_000, h = 4_000) =>
  applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: 0,
    w_mm: w,
    h_mm: h,
    name,
    room_type: 'bedroom',
  });

/** Three 3 by 4 m rooms in a row: A, B, C. */
const row = () => rect(rect(rect(createBlankPlan('Row'), 0, 'A'), 3_000, 'B'), 6_000, 'C');

const box = () => rect(createBlankPlan('Box'), 0, 'Bedroom', 4_000, 3_000);

const door = (wall_id: string, offset_mm: number, id = 'd1'): PlanOpening => ({
  id,
  wall_id,
  kind: 'door',
  offset_mm,
  width_mm: 900,
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'left',
  side: 1,
  provenance: { source: 'user', confidence: null, uncertainty_mm: 10, note: null },
});

/**
 * A 6 by 6 m home: A (top left) and B (top right) above a hall H, one long wall between them and
 * the hall, the entrance in the bottom wall. A's only door is in the long wall at 2.4 m.
 */
function cutPlan(): PlanScene {
  const base = createBlankPlan('Cut');
  const level = base.levels[0]!.id;
  const n = (id: string, x: number, y: number) => ({ id, level_id: level, x_mm: x, y_mm: y });
  const prov = { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null };
  const w = (id: string, a: string, b: string) => ({
    id,
    a,
    b,
    thickness_mm: 115,
    kind: 'interior' as const,
    length: prov,
  });
  const room = (id: string, name: string, x: number, y: number) => ({
    id,
    level_id: level,
    name,
    type: 'bedroom' as const,
    anchor: { x_mm: x, y_mm: y },
    finishes: null,
  });
  return {
    ...base,
    nodes: [
      n('n1', 0, 0),
      n('n2', 3_000, 0),
      n('n3', 6_000, 0),
      n('n4', 6_000, 3_000),
      n('n5', 6_000, 6_000),
      n('n6', 0, 6_000),
      n('n7', 0, 3_000),
      n('n8', 3_000, 3_000),
    ],
    walls: [
      w('top1', 'n1', 'n2'),
      w('top2', 'n2', 'n3'),
      w('right', 'n3', 'n5'),
      w('bottom', 'n5', 'n6'),
      w('left', 'n6', 'n1'),
      w('long', 'n7', 'n4'),
      w('mid', 'n2', 'n8'),
    ],
    openings: [door('long', 2_400, 'dA'), door('long', 4_500, 'dB'), door('bottom', 3_000, 'dIn')],
    rooms: [
      room('A', 'Bedroom 1', 1_500, 1_500),
      room('B', 'Bedroom 2', 4_500, 1_500),
      room('H', 'Hall', 3_000, 4_500),
    ],
  };
}

const lengthOf = (p: PlanScene, id: string) => analysePlan(p).walls.get(id)!.length_mm;
const roomWidth = (p: PlanScene, name: string) => {
  const g = analysePlan(p).rooms.find((r) => r.room.name === name)!;
  const xs = g.polygon!.map((q) => q.x);
  return Math.max(...xs) - Math.min(...xs);
};
const anchorsInside = (p: PlanScene) =>
  analysePlan(p).rooms.every(
    (g) => g.polygon && pointInPolygon({ x: g.room.anchor.x_mm, y: g.room.anchor.y_mm }, g.polygon),
  );
const refusal = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(PlanCommandError);
    return (e as Error).message;
  }
  throw new Error('expected a refusal');
};

describe('move_elements (DS-028)', () => {
  it('moves nodes, keeps openings on moved walls and stretches connected walls', () => {
    let p = box();
    // Right wall w2 (n2 to n3); a door on it and one on the top wall w1.
    p = { ...p, openings: [door('w2', 1_500, 'd1'), door('w1', 3_500, 'd2')] };
    const moved = applyPlanCommand(p, {
      type: 'move_elements',
      node_ids: ['n2', 'n3'],
      dx_mm: 500,
      dy_mm: 0,
    });
    expect(lengthOf(moved, 'w1')).toBe(4_500);
    expect(lengthOf(moved, 'w2')).toBe(3_000);
    expect(moved.openings.find((o) => o.id === 'd1')!.offset_mm).toBe(1_500);
    expect(moved.openings.find((o) => o.id === 'd2')!.offset_mm).toBe(3_500);
    // The moved wall keeps its provenance; the stretched ones rest on the person's word.
    expect(moved.walls.find((w) => w.id === 'w2')!.length).toEqual(
      p.walls.find((w) => w.id === 'w2')!.length,
    );
    expect(moved.walls.find((w) => w.id === 'w1')!.length.source).toBe('user');
    expect(anchorsInside(moved)).toBe(true);
  });

  it('pulls a door the move pushed off its wall back on, and refuses when it cannot fit', () => {
    const p = { ...box(), openings: [door('w1', 3_500)] };
    const moved = applyPlanCommand(p, {
      type: 'move_elements',
      node_ids: ['n2', 'n3'],
      dx_mm: -800,
      dy_mm: 0,
    });
    expect(lengthOf(moved, 'w1')).toBe(3_200);
    expect(moved.openings[0]!.offset_mm).toBe(3_200 - 450 - 50);
    expect(
      refusal(() =>
        applyPlanCommand(p, {
          type: 'move_elements',
          node_ids: ['n2', 'n3'],
          dx_mm: -3_200,
          dy_mm: 0,
        }),
      ),
    ).toBe('The door on that wall would no longer fit.');
  });

  it('refuses a move that shortens a stretched wall below 100 mm', () => {
    expect(
      refusal(() =>
        applyPlanCommand(box(), {
          type: 'move_elements',
          node_ids: ['n2', 'n3'],
          dx_mm: -3_950,
          dy_mm: 0,
        }),
      ),
    ).toBe('That move would make a wall shorter than 100 mm.');
  });

  it('refuses walls that would newly cross, and a room turned inside out', () => {
    // An extra wall to the right of the box, then drag the box's left wall through it.
    let p = applyPlanCommand(box(), {
      type: 'add_wall',
      a: { x: 5_000, y: -1_000 },
      b: { x: 5_000, y: 4_000 },
    });
    expect(
      refusal(() =>
        applyPlanCommand(p, {
          type: 'move_elements',
          node_ids: ['n2', 'n3'],
          dx_mm: 1_500,
          dy_mm: 0,
        }),
      ),
    ).toBe('Walls would cross. Move it less far, or move the other wall first.');
    p = box();
    expect(
      refusal(() =>
        applyPlanCommand(p, {
          type: 'move_elements',
          node_ids: ['n2', 'n3'],
          dx_mm: -4_500,
          dy_mm: 0,
        }),
      ),
    ).toBe('That move would turn a room inside out.');
  });

  it('validates its input', () => {
    expect(
      refusal(() =>
        applyPlanCommand(box(), { type: 'move_elements', node_ids: ['nope'], dx_mm: 1, dy_mm: 0 }),
      ),
    ).toBe('No node nope.');
    expect(
      refusal(() =>
        applyPlanCommand(box(), {
          type: 'move_elements',
          node_ids: ['n1'],
          dx_mm: Number.NaN,
          dy_mm: 0,
        }),
      ),
    ).toBe('That move is outside the sheet.');
    expect(
      refusal(() =>
        applyPlanCommand(box(), {
          type: 'move_elements',
          node_ids: ['n1'],
          dx_mm: 0,
          dy_mm: 201_000,
        }),
      ),
    ).toBe('That would move part of the plan off the sheet.');
  });

  it('on an image with no scale a stretched wall stays an estimate; a calibrated wall moved whole stays calibrated', () => {
    const image = (calibrated: boolean) =>
      applyPlanCommand(createBlankPlan('Traced'), {
        type: 'set_underlay',
        underlay: {
          file_name: 'p.png',
          width_px: 1_000,
          height_px: 800,
          mm_per_px: 10,
          calibrated,
          opacity: 0.5,
        },
      });
    const trace = (calibrated: boolean) => {
      const p = image(calibrated);
      return applyPlanCommand(p, {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 4_000,
        h_mm: 3_000,
        name: 'Bedroom',
        room_type: 'bedroom',
        source: tracedSource(p),
      });
    };
    const un = applyPlanCommand(trace(false), {
      type: 'move_elements',
      node_ids: ['n2', 'n3'],
      dx_mm: 300,
      dy_mm: 0,
    });
    expect(un.walls.some((w) => w.length.source === 'user')).toBe(false);
    expect(un.walls.find((w) => w.id === 'w1')!.length.note).toBe(UNSCALED_TRACED_NOTE);
    const cal = applyPlanCommand(trace(true), {
      type: 'move_elements',
      node_ids: ['n2', 'n3'],
      dx_mm: 300,
      dy_mm: 0,
    });
    expect(cal.walls.find((w) => w.id === 'w2')!.length.source).toBe('calibrated');
    expect(cal.walls.find((w) => w.id === 'w1')!.length.source).toBe('user');
  });
});

/** The far end of a hinged door's leaf (the StaticLayer drawing rule). */
function doorTip(p: PlanScene, id: string) {
  const an = analysePlan(p);
  const o = an.openings.find((x) => x.opening.id === id)!;
  const g = o.wall!;
  const hinge = pointAt(g, o.opening.offset_mm - o.opening.width_mm / 2);
  const s = o.opening.side;
  return {
    hinge,
    tip: {
      x: hinge.x - g.dir.y * s * o.opening.width_mm,
      y: hinge.y + g.dir.x * s * o.opening.width_mm,
    },
  };
}

describe('rotate_elements (DS-028)', () => {
  const all = (p: PlanScene) => p.nodes.map((n) => n.id);

  it('four quarter turns give back the original plan', () => {
    const p = { ...box(), openings: [door('w1', 1_500)] };
    let q = p;
    for (let i = 0; i < 4; i++)
      q = applyPlanCommand(q, { type: 'rotate_elements', node_ids: all(q), quarter_turns: 1 });
    expect(q.nodes).toEqual(p.nodes);
    expect(q.walls).toEqual(p.walls);
    expect(q.openings).toEqual(p.openings);
    expect(q.rooms).toEqual(p.rooms);
  });

  it('turns door swings and sides with the walls', () => {
    const p = { ...box(), openings: [door('w1', 1_500)] };
    const centre = { x_mm: 2_000, y_mm: 1_500 };
    const turn = (v: { x: number; y: number }) => ({
      x: 2_000 - (v.y - 1_500),
      y: 1_500 + (v.x - 2_000),
    });
    const q = applyPlanCommand(p, {
      type: 'rotate_elements',
      node_ids: all(p),
      quarter_turns: 1,
      centre,
    });
    const before = doorTip(p, 'd1');
    const after = doorTip(q, 'd1');
    expect(after.hinge.x).toBeCloseTo(turn(before.hinge).x);
    expect(after.hinge.y).toBeCloseTo(turn(before.hinge).y);
    expect(after.tip.x).toBeCloseTo(turn(before.tip).x);
    expect(after.tip.y).toBeCloseTo(turn(before.tip).y);
    // Whole walls turn, so lengths and their provenance are unchanged; the room stays closed.
    expect(q.walls.map((w) => w.length)).toEqual(p.walls.map((w) => w.length));
    expect(anchorsInside(q)).toBe(true);
    expect(
      refusal(() =>
        applyPlanCommand(p, { type: 'rotate_elements', node_ids: all(p), quarter_turns: 0.5 }),
      ),
    ).toMatch(/quarter turns/);
  });
});

describe('duplicate_elements (DS-028)', () => {
  it('copies a room with new unique ids, the same provenance and a "copy" name', () => {
    const p = { ...box(), openings: [door('w1', 1_500)] };
    const roomId = p.rooms[0]!.id;
    const q = applyPlanCommand(p, {
      type: 'duplicate_elements',
      ids: [roomId],
      dx_mm: 5_000,
      dy_mm: 0,
    });
    expect(q.walls).toHaveLength(8);
    expect(q.nodes).toHaveLength(8);
    expect(q.openings).toHaveLength(2);
    expect(q.rooms.map((r) => r.name)).toEqual(['Bedroom', 'Bedroom copy']);
    const ids = [q.nodes, q.walls, q.openings, q.rooms].flat().map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(planIds(q).size).toBe(planIds(p).size + 4 + 4 + 1 + 1);
    expect(q.walls.slice(4).map((w) => w.length)).toEqual(p.walls.map((w) => w.length));
    expect(q.openings[1]!.provenance).toEqual(p.openings[0]!.provenance);
    expect(analysePlan(q).rooms.every((r) => r.polygon)).toBe(true);
  });

  it('refuses past the limits, with the count', () => {
    const p = gridPlan(400);
    expect(
      refusal(() =>
        applyPlanCommand(p, {
          type: 'duplicate_elements',
          ids: [p.walls[0]!.id],
          dx_mm: 1_000,
          dy_mm: 0,
        }),
      ),
    ).toBe('Duplicating would pass the 400-wall limit for a floor (400 now, 1 more).');
    expect(
      refusal(() =>
        applyPlanCommand(box(), { type: 'duplicate_elements', ids: ['d9'], dx_mm: 0, dy_mm: 0 }),
      ),
    ).toMatch(/Select walls or rooms/);
  });
});

describe('move_room (DS-028)', () => {
  it('drags a room between two neighbours: shared walls move, neighbours resize, outer walls stretch', () => {
    const p = row();
    const b = p.rooms.find((r) => r.name === 'B')!.id;
    const q = applyPlanCommand(p, { type: 'move_room', id: b, dx_mm: 500, dy_mm: 0 });
    expect(roomWidth(q, 'A')).toBe(3_500);
    expect(roomWidth(q, 'B')).toBe(3_000);
    expect(roomWidth(q, 'C')).toBe(2_500);
    expect(analysePlan(q).overlaps).toEqual([]);
    expect(analysePlan(q).rooms.every((g) => g.rectangle)).toBe(true);
    expect(anchorsInside(q)).toBe(true);
    expect(validatePlan(q).filter((f) => f.rule_id === 'PL-GEO-01')).toEqual([]);
  });

  it('refuses a drag that would bend a straight wall, squash a neighbour, or move an odd shape', () => {
    const p = row();
    const b = p.rooms.find((r) => r.name === 'B')!.id;
    expect(
      refusal(() => applyPlanCommand(p, { type: 'move_room', id: b, dx_mm: 0, dy_mm: 500 })),
    ).toMatch(/bend a straight wall/);
    expect(
      refusal(() => applyPlanCommand(p, { type: 'move_room', id: b, dx_mm: 2_950, dy_mm: 0 })),
    ).toBe('That move would make a wall shorter than 100 mm.');
    // An L-shaped room (a corner cut out) cannot be dragged before angled-wall support.
    let l = applyPlanCommand(createBlankPlan('L'), {
      type: 'add_wall',
      a: { x: 0, y: 0 },
      b: { x: 4_000, y: 0 },
    });
    for (const [a, c] of [
      [
        [4_000, 0],
        [4_000, 2_000],
      ],
      [
        [4_000, 2_000],
        [2_000, 2_000],
      ],
      [
        [2_000, 2_000],
        [2_000, 4_000],
      ],
      [
        [2_000, 4_000],
        [0, 4_000],
      ],
      [
        [0, 4_000],
        [0, 0],
      ],
    ] as const)
      l = applyPlanCommand(l, {
        type: 'add_wall',
        a: { x: a[0], y: a[1] },
        b: { x: c[0], y: c[1] },
      });
    expect(
      refusal(() =>
        applyPlanCommand(l, { type: 'move_room', id: l.rooms[0]!.id, dx_mm: 100, dy_mm: 0 }),
      ),
    ).toBe('Drag works for rectangular rooms for now.');
  });

  it('a drag that cuts a room off from the entrance gives a new PL-GEO-04 finding', () => {
    const p = cutPlan();
    expect(validatePlan(p).filter((f) => f.rule_id === 'PL-GEO-04')).toEqual([]);
    const q = applyPlanCommand(p, { type: 'move_room', id: 'B', dx_mm: -1_000, dy_mm: 0 });
    const cut = validatePlan(q).filter((f) => f.rule_id === 'PL-GEO-04');
    expect(cut.map((f) => f.element_ids)).toEqual([['A']]);
    // The outer walls stretched, the right wall moved whole.
    expect(lengthOf(q, 'top1')).toBe(2_000);
    expect(lengthOf(q, 'right')).toBe(6_000);
    expect(q.walls.find((w) => w.id === 'top1')!.length.source).toBe('user');
    expect(anchorsInside(q)).toBe(true);
  });
});

describe('history: every new command is one step', () => {
  const cases: [string, () => PlanScene, (p: PlanScene) => PlanCommand][] = [
    [
      'move_elements',
      box,
      () => ({ type: 'move_elements', node_ids: ['n2', 'n3'], dx_mm: 200, dy_mm: 0 }),
    ],
    [
      'rotate_elements',
      box,
      (p) => ({ type: 'rotate_elements', node_ids: p.nodes.map((n) => n.id), quarter_turns: 1 }),
    ],
    [
      'duplicate_elements',
      box,
      (p) => ({ type: 'duplicate_elements', ids: [p.rooms[0]!.id], dx_mm: 1_000, dy_mm: 1_000 }),
    ],
    ['move_room', row, (p) => ({ type: 'move_room', id: p.rooms[1]!.id, dx_mm: 300, dy_mm: 0 })],
  ];
  for (const [name, make, cmd] of cases)
    it(name, () => {
      const p = make();
      const h = runPlan(startPlanHistory(p), cmd(p));
      expect(h.past).toHaveLength(1);
      expect(h.present).not.toBe(p);
      expect(undoPlan(h).present).toBe(p);
    });

  it('a held arrow key amends one step (amendPlan)', () => {
    const p = box();
    const nudge: PlanCommand = {
      type: 'move_elements',
      node_ids: ['n2', 'n3'],
      dx_mm: 100,
      dy_mm: 0,
    };
    let h = runPlan(startPlanHistory(p), nudge);
    h = amendPlan(h, nudge);
    h = amendPlan(h, nudge);
    expect(h.past).toHaveLength(1);
    expect(lengthOf(h.present, 'w1')).toBe(4_300);
    expect(undoPlan(h).present).toBe(p);
  });
});
