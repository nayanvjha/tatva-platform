import { PlanLimits, type PlanAnnotation, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  anchorAt,
  angleFromHorizontal,
  applyPlanCommand,
  applyPlanCommands,
  chainDimensionCommands,
  createBlankPlan,
  deleteCommands,
  dimensionGeom,
  pruneSelection,
  selectionFromIds,
  selectionSummary,
  NOTE_LIMIT_MESSAGE,
  DIMENSION_LIMIT_MESSAGE,
  offsetFor,
  outerExtents,
  outerExtentsOf,
  planSvg,
  type PlanCommand,
  PlanCommandError,
  roomSizeLines,
  runPlan,
  startPlanHistory,
  stateOfSource,
  storedDimensionLines,
  undoPlan,
} from './index';
import { loop, planFrom } from './fixtures/angled-plans';

/** One 4 by 3 m room with its corner at the origin. */
const box = () =>
  applyPlanCommand(createBlankPlan('Box'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });

const nodeAt = (p: PlanScene, x: number, y: number) => {
  const n = p.nodes.find((q) => q.x_mm === x && q.y_mm === y);
  if (!n) throw new Error(`no node at ${x},${y}`);
  return n.id;
};

const wallBetween = (p: PlanScene, a: string, b: string) =>
  p.walls.find((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a))!.id;

const geom = (p: PlanScene, id: string) =>
  dimensionGeom(
    p,
    p.dimensions.find((d) => d.id === id)!,
  )!;

function withTopDimension() {
  const p = box();
  return applyPlanCommand(p, {
    type: 'add_dimension',
    a: { type: 'node', node_id: nodeAt(p, 0, 0) },
    b: { type: 'node', node_id: nodeAt(p, 4_000, 0) },
    offset_mm: 600,
  });
}

describe('dimension lines (DS-029)', () => {
  it('stores an aligned dimension without its number and reads the length from the corners', () => {
    const p = withTopDimension();
    expect(PlanScene.safeParse(p).success).toBe(true);
    const d = p.dimensions[0]!;
    expect(d).toMatchObject({ id: 'dim1', kind: 'aligned', offset_mm: 600, layer_id: null });
    expect(Object.keys(d)).not.toContain('value_mm');
    const g = geom(p, 'dim1');
    expect(g.value_mm).toBe(4_000);
    expect(g.attached).toEqual({ a: true, b: true });
    // The line sits 600 mm off the measured points, square to them.
    expect(Math.abs(g.la.y - g.a.y)).toBe(600);
  });

  it('follows a corner that moves and shows the new length', () => {
    const p = withTopDimension();
    const moved = applyPlanCommand(p, {
      type: 'move_node',
      id: nodeAt(p, 4_000, 0),
      x_mm: 4_500,
      y_mm: 0,
    });
    expect(geom(moved, 'dim1').value_mm).toBe(4_500);
    expect(moved.dimensions[0]).toEqual(p.dimensions[0]);
  });

  it('becomes detached, not deleted, when its corner goes, and stays at the last points', () => {
    const p = withTopDimension();
    const c = nodeAt(p, 4_000, 0);
    const walls = p.walls.filter((w) => w.a === c || w.b === c).map((w) => w.id);
    const after = applyPlanCommands(
      p,
      walls.map((id): PlanCommand => ({ type: 'remove_wall', id })),
    );
    expect(after.nodes.some((n) => n.id === c)).toBe(false);
    expect(after.dimensions).toHaveLength(1);
    expect(after.dimensions[0]!.b).toEqual({ type: 'point', x_mm: 4_000, y_mm: 0 });
    const g = geom(after, 'dim1');
    expect(g.attached).toEqual({ a: true, b: false });
    expect(g.value_mm).toBe(4_000);
    expect(PlanScene.safeParse(after).success).toBe(true);
  });

  it('adds a chain of three as one undo step, each end on a corner where there is one', () => {
    const p = box();
    const pts = [
      { x: 0, y: 3_000 },
      { x: 1_000, y: 3_000 },
      { x: 2_500, y: 3_000 },
      { x: 4_000, y: 3_000 },
    ];
    const cmds = chainDimensionCommands(p, pts, -500);
    expect(cmds).toHaveLength(3);
    const h = runPlan(startPlanHistory(p), cmds);
    expect(h.past).toHaveLength(1);
    const values = h.present.dimensions.map((d) => geom(h.present, d.id).value_mm);
    expect(values).toEqual([1_000, 1_500, 1_500]);
    expect(h.present.dimensions[0]!.a).toEqual({ type: 'node', node_id: nodeAt(p, 0, 3_000) });
    expect(h.present.dimensions[1]!.a.type).toBe('point');
    expect(undoPlan(h).present.dimensions).toHaveLength(0);
  });

  it('refuses two points that are the same, a far offset, a missing corner and the limit', () => {
    const p = box();
    const at = { type: 'point', x_mm: 100, y_mm: 100 } as const;
    expect(() =>
      applyPlanCommand(p, { type: 'add_dimension', a: at, b: at, offset_mm: 0 }),
    ).toThrow('Pick two different points');
    expect(() =>
      applyPlanCommand(p, {
        type: 'add_dimension',
        a: at,
        b: { type: 'point', x_mm: 900, y_mm: 100 },
        offset_mm: 25_000,
      }),
    ).toThrow(PlanCommandError);
    expect(() =>
      applyPlanCommand(p, {
        type: 'add_dimension',
        a: { type: 'node', node_id: 'nope' },
        b: at,
        offset_mm: 0,
      }),
    ).toThrow('No corner nope');
    const one = withTopDimension().dimensions[0]!;
    const full: PlanScene = {
      ...p,
      dimensions: Array.from({ length: PlanLimits.dimensions }, (_, i) => ({
        ...one,
        id: `d${i}`,
      })),
    };
    expect(() =>
      applyPlanCommand(full, {
        type: 'add_dimension',
        a: at,
        b: { type: 'point', x_mm: 900, y_mm: 100 },
        offset_mm: 0,
      }),
    ).toThrow(DIMENSION_LIMIT_MESSAGE);
  });

  it('moves its line and removes as single commands, and never marks the plan edited', () => {
    const p = { ...withTopDimension(), origin: { ...box().origin, edited: false } };
    const moved = applyPlanCommand(p, {
      type: 'update_dimension',
      id: 'dim1',
      patch: { offset_mm: -900 },
    });
    expect(moved.dimensions[0]!.offset_mm).toBe(-900);
    expect(moved.origin.edited).toBe(false);
    expect(applyPlanCommand(moved, { type: 'remove_dimension', id: 'dim1' }).dimensions).toEqual(
      [],
    );
  });

  it('works out the offset side and the angle from horizontal', () => {
    expect(offsetFor({ x: 0, y: 0 }, { x: 1_000, y: 0 }, { x: 500, y: 300 })).toBe(300);
    expect(offsetFor({ x: 0, y: 0 }, { x: 1_000, y: 0 }, { x: 500, y: -300 })).toBe(-300);
    expect(angleFromHorizontal({ x: 0, y: 0 }, { x: 1_000, y: 0 })).toBe(0);
    expect(angleFromHorizontal({ x: 0, y: 0 }, { x: 0, y: -1_000 })).toBe(90);
    expect(angleFromHorizontal({ x: 0, y: 0 }, { x: 1_000, y: -1_000 })).toBe(45);
    expect(angleFromHorizontal({ x: 0, y: 0 }, { x: -1_000, y: -1_000 })).toBe(135);
    expect(anchorAt(box(), { x: 0, y: 0 }).type).toBe('node');
    expect(anchorAt(box(), { x: 10, y: 0 })).toEqual({ type: 'point', x_mm: 10, y_mm: 0 });
  });
});

describe('automatic room sizes (DS-029)', () => {
  it('gives the inside width and depth of a rectangle, between wall faces', () => {
    const p = box();
    const an = analysePlan(p);
    const room = p.rooms[0]!;
    const t = p.walls[0]!.thickness_mm;
    const lines = roomSizeLines(an, room.id);
    expect(lines.map((l) => [l.axis, l.value_mm, l.overall])).toEqual([
      ['width', 4_000 - t, false],
      ['depth', 3_000 - t, false],
    ]);
  });

  it('gives the bounding sizes of an L-shaped room, marked overall', () => {
    let p = createBlankPlan('L');
    const pts = [
      [0, 0],
      [4_000, 0],
      [4_000, 2_000],
      [2_000, 2_000],
      [2_000, 4_000],
      [0, 4_000],
    ];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i]!;
      const [bx, by] = pts[(i + 1) % pts.length]!;
      p = applyPlanCommand(p, {
        type: 'add_wall',
        a: { x: ax!, y: ay! },
        b: { x: bx!, y: by! },
        thickness_mm: 200,
      });
    }
    const an = analysePlan(p);
    const g = an.rooms.find((r) => r.polygon);
    expect(g?.rectangle).toBe(false);
    const lines = roomSizeLines(an, g!.room.id);
    expect(lines.map((l) => [l.axis, l.value_mm, l.overall])).toEqual([
      ['width', 3_800, true],
      ['depth', 3_800, true],
    ]);
  });

  it('draws nothing for a room that is not closed', () => {
    const p = applyPlanCommand(createBlankPlan('Open'), {
      type: 'add_room',
      name: 'Hall',
      room_type: 'living',
      x_mm: 500,
      y_mm: 500,
    });
    expect(roomSizeLines(analysePlan(p), p.rooms[0]!.id)).toEqual([]);
  });
});

describe('notes and labels (DS-029)', () => {
  const add = (p: PlanScene, extra: Partial<Extract<PlanCommand, { type: 'add_annotation' }>>) =>
    applyPlanCommand(p, {
      type: 'add_annotation',
      text: 'Keep this wall',
      at: { x_mm: 1_000, y_mm: 1_000 },
      ...extra,
    });

  it('adds, edits and removes a note, each as one step', () => {
    const p = box();
    let h = runPlan(startPlanHistory(p), {
      type: 'add_annotation',
      text: '  Check the beam  ',
      at: { x_mm: 1_000, y_mm: 1_000 },
      size: 'large',
    });
    const note = h.present.annotations[0]!;
    expect(note).toMatchObject<Partial<PlanAnnotation>>({
      id: 'note1',
      kind: 'text',
      text: 'Check the beam',
      size: 'large',
      rotation_deg: 0,
      target_id: null,
      layer_id: null,
    });
    expect(PlanScene.safeParse(h.present).success).toBe(true);
    h = runPlan(h, {
      type: 'update_annotation',
      id: 'note1',
      patch: { text: 'Beam checked', rotation_deg: 90, at: { x_mm: 1_500, y_mm: 900 } },
    });
    expect(h.present.annotations[0]).toMatchObject({
      text: 'Beam checked',
      rotation_deg: 90,
      at: { x_mm: 1_500, y_mm: 900 },
    });
    h = runPlan(h, { type: 'remove_annotation', id: 'note1' });
    expect(h.present.annotations).toEqual([]);
    expect(h.past).toHaveLength(3);
    expect(undoPlan(h).present.annotations[0]!.text).toBe('Beam checked');
  });

  it('keeps text to 200 characters, refuses an empty note and odd turns', () => {
    const p = box();
    expect(add(p, { text: 'x'.repeat(200) }).annotations[0]!.text).toHaveLength(200);
    expect(() => add(p, { text: 'x'.repeat(201) })).toThrow('up to 200 characters');
    expect(() => add(p, { text: '   ' })).toThrow('Type the note first.');
    expect(() => add(p, { rotation_deg: 45 })).toThrow('0 or 90 degrees');
    expect(add(p, { text: 'a\u0007b' }).annotations[0]!.text).toBe('ab');
  });

  it('stores markup as plain text, exactly as typed', () => {
    const text = '<script>alert(1)</script><img src=x onerror=alert(2)>';
    expect(add(box(), { text }).annotations[0]!.text).toBe(text);
  });

  it('refuses a note past the limit with the number from the contract', () => {
    const one = add(box(), {}).annotations[0]!;
    const full: PlanScene = {
      ...box(),
      annotations: Array.from({ length: PlanLimits.annotations }, (_, i) => ({
        ...one,
        id: `a${i}`,
      })),
    };
    expect(() => add(full, {})).toThrow(NOTE_LIMIT_MESSAGE);
    expect(NOTE_LIMIT_MESSAGE).toBe('This plan has the most notes it can hold (300).');
  });

  it('a label attached to a room moves with the room', () => {
    const p = box();
    const room = p.rooms[0]!;
    const labelled = add(p, { target_id: room.id, at: { x_mm: 2_000, y_mm: 1_000 } });
    expect(labelled.annotations[0]!.kind).toBe('room_note');
    const moved = applyPlanCommand(labelled, {
      type: 'move_room',
      id: room.id,
      dx_mm: 1_000,
      dy_mm: 500,
    });
    expect(moved.annotations[0]!.at).toEqual({ x_mm: 3_000, y_mm: 1_500 });
  });

  it('a label attached to a wall moves with the wall and keeps its place when the wall goes', () => {
    const p = box();
    const top = wallBetween(p, nodeAt(p, 0, 0), nodeAt(p, 4_000, 0));
    const labelled = add(p, { target_id: top, at: { x_mm: 2_000, y_mm: -600 } });
    expect(labelled.annotations[0]!.kind).toBe('leader');
    const moved = applyPlanCommand(labelled, {
      type: 'move_wall',
      id: top,
      dx_mm: 0,
      dy_mm: -300,
    });
    expect(moved.annotations[0]!.at).toEqual({ x_mm: 2_000, y_mm: -900 });
    const gone = applyPlanCommand(moved, { type: 'remove_wall', id: top });
    expect(gone.annotations[0]).toMatchObject({
      target_id: null,
      at: { x_mm: 2_000, y_mm: -900 },
    });
    expect(PlanScene.safeParse(gone).success).toBe(true);
  });

  it('refuses a target that is not a room, wall or opening', () => {
    const p = withTopDimension();
    expect(() => add(p, { target_id: 'dim1' })).toThrow('attached to a room, a wall');
  });
});

describe('selecting notes and dimensions (DS-029)', () => {
  it('selects, summarises, deletes as one step and prunes notes and dimensions', () => {
    const p = applyPlanCommand(withTopDimension(), {
      type: 'add_annotation',
      text: 'Hi',
      at: { x_mm: 0, y_mm: 0 },
    });
    const set = selectionFromIds(p, ['note1', 'dim1']);
    expect(set.items.map((x) => x.kind)).toEqual(['annotation', 'dimension']);
    expect(selectionSummary(p, set)).toBe('1 note, 1 dimension');
    const h = runPlan(startPlanHistory(p), deleteCommands(p, set));
    expect(h.past).toHaveLength(1);
    expect(h.present.annotations).toEqual([]);
    expect(h.present.dimensions).toEqual([]);
    expect(pruneSelection(h.present, set).items).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// W1.04: the overall size over the outer wall faces, and stored dimensions on every output.

const thick = (p: PlanScene, mm: number, only?: string[]): PlanScene => ({
  ...p,
  walls: p.walls.map((w) => (!only || only.includes(w.id) ? { ...w, thickness_mm: mm } : w)),
});

describe('outer extents (W1.04)', () => {
  it('measures a 9000 by 6000 centre-line rectangle with 230 mm walls as 9230 by 6230 (AC-01)', () => {
    const p = thick(
      planFrom(
        loop([
          [0, 0],
          [9_000, 0],
          [9_000, 6_000],
          [0, 6_000],
        ]),
      ),
      230,
    );
    const e = outerExtents(p)!;
    expect(e).toMatchObject({ minX: -115, minY: -115, maxX: 9_115, maxY: 6_115 });
    expect([e.width_mm, e.depth_mm]).toEqual([9_230, 6_230]);
  });

  it('measures an L shape over its outer faces', () => {
    const p = thick(
      planFrom(
        loop([
          [0, 0],
          [6_000, 0],
          [6_000, 3_000],
          [3_000, 3_000],
          [3_000, 6_000],
          [0, 6_000],
        ]),
      ),
      230,
    );
    const e = outerExtents(p)!;
    expect([e.width_mm, e.depth_mm]).toEqual([6_230, 6_230]);
  });

  it('measures a square turned 45 degrees to its outer mitred corners', () => {
    const c = 10_000;
    const h = Math.round((4_000 * Math.SQRT2) / 2);
    const p = thick(
      planFrom(
        loop([
          [c, c - h],
          [c + h, c],
          [c, c + h],
          [c - h, c],
        ]),
      ),
      200,
    );
    const e = outerExtents(p)!;
    // Each outer corner sits half the thickness times root two beyond the centre-line corner.
    const want = 2 * h + 2 * Math.round(100 * Math.SQRT2);
    expect(Math.abs(e.width_mm - want)).toBeLessThanOrEqual(1);
    expect(Math.abs(e.depth_mm - want)).toBeLessThanOrEqual(1);
  });

  it('uses each wall its own thickness (mixed thickness)', () => {
    const base = planFrom(
      loop([
        [0, 0],
        [9_000, 0],
        [9_000, 6_000],
        [0, 6_000],
      ]),
    );
    const left = base.walls.find((w) => {
      const a = base.nodes.find((n) => n.id === w.a)!;
      const b = base.nodes.find((n) => n.id === w.b)!;
      return a.x_mm === 0 && b.x_mm === 0;
    })!.id;
    const p = thick(thick(base, 230), 300, [left]);
    const e = outerExtents(p)!;
    expect(e.minX).toBe(-150);
    expect([e.width_mm, e.depth_mm]).toEqual([9_265, 6_230]);
  });

  it('is null for a level with no walls, and agrees with the analysis it is given', () => {
    expect(outerExtents(createBlankPlan('Empty'))).toBeNull();
    const p = box();
    const an = analysePlan(p);
    expect(outerExtentsOf(an)).toEqual(outerExtents(p, null, an));
  });
});

describe('stored dimension lines on every output (W1.04)', () => {
  it('reads the number from the geometry and marks it " est." unless both ends are measured corners', () => {
    const p = withTopDimension();
    const an = analysePlan(p);
    const [line] = storedDimensionLines(p, p, an, p.levels[0]!.id);
    expect(line!.shown_mm).toBe(4_000);
    const estimated = p.walls.some((w) => stateOfSource(w.length.source) === 'estimated');
    expect(line!.estimated).toBe(estimated);
    // Free point ends are never a measurement.
    const q = applyPlanCommand(p, {
      type: 'add_dimension',
      a: { type: 'point', x_mm: 0, y_mm: 5_000 },
      b: { type: 'point', x_mm: 2_450, y_mm: 5_000 },
      offset_mm: 300,
    });
    const lines = storedDimensionLines(q, q, analysePlan(q), q.levels[0]!.id);
    const free = lines.find((l) => l.shown_mm === 2_450)!;
    expect(free.estimated).toBe(true);
    expect(free.attached).toEqual({ a: false, b: false });
  });

  it('marks a node no wall reaches as estimated, even when every wall is site verified (PR #26 review)', () => {
    const p = withTopDimension();
    const verified: PlanScene = {
      ...p,
      walls: p.walls.map((w) => ({ ...w, length: { ...w.length, source: 'site_verified' } })),
    };
    const an = analysePlan(verified);
    const [corner] = storedDimensionLines(verified, verified, an, p.levels[0]!.id);
    expect(corner!.estimated).toBe(false);
    const free = { ...verified.nodes[0]!, id: 'nfree', x_mm: 2_000, y_mm: 5_000 };
    const d = verified.dimensions[0]!;
    const loose: PlanScene = {
      ...verified,
      nodes: [...verified.nodes, free],
      dimensions: [{ ...d, b: { type: 'node', node_id: 'nfree' } }],
    };
    const [line] = storedDimensionLines(loose, loose, analysePlan(loose), p.levels[0]!.id);
    expect(line!.estimated).toBe(true);
  });

  it('skips a dimension whose anchor node is gone (AC-05)', () => {
    const p = withTopDimension();
    const d = p.dimensions[0]!;
    const broken: PlanScene = {
      ...p,
      dimensions: [{ ...d, a: { type: 'node', node_id: 'gone' } }],
    };
    expect(storedDimensionLines(broken, broken, analysePlan(broken), p.levels[0]!.id)).toEqual([]);
  });
});

describe('stored dimension text reads like the overall dimension (W1.04)', () => {
  it('a vertical stored dimension turns -90 on the SVG (bottom to top), never +90', () => {
    const p = box();
    for (const [a, b] of [
      [nodeAt(p, 0, 0), nodeAt(p, 0, 3_000)],
      [nodeAt(p, 0, 3_000), nodeAt(p, 0, 0)],
    ] as const) {
      const q = applyPlanCommand(p, {
        type: 'add_dimension',
        a: { type: 'node', node_id: a },
        b: { type: 'node', node_id: b },
        offset_mm: 500,
      });
      const svg = planSvg(q);
      const t = /<text class="dim-stored"[^>]*transform="rotate\((-?[\d.]+) /.exec(svg);
      expect(t?.[1]).toBe('-90');
      // The overall depth beside it turns the same way.
      expect(svg).toMatch(/<text class="dim-overall"[^>]*transform="rotate\(-90 /);
    }
  });
});
