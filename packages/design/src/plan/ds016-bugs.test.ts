import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan, type PlanAnalysis } from './analyse';
import { applyPlanCommand, PlanCommandError } from './commands';
import { loop, planFrom, type RoomPin, type Seg } from './fixtures/angled-plans';
import { selfIntersects } from './robust';
import { validatePlan } from './validate';

/**
 * Regression tests for the engine bugs DS-016's robustness suite left for DS-014
 * (`records/DS-016/bugs-for-DS-014.md`), each on the counterexample from that list. The DS-016
 * corpus fixtures are on its own branch; these pin the same plans here.
 */

const rect = (x: number, y: number, w: number, h: number): Seg[] =>
  loop([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);

/** vertices - edges + bounded faces = connected groups, on the closed part of the graph. */
function euler(an: PlanAnalysis): { lhs: number; groups: number } {
  const vs = new Set<string>();
  const parent = new Map<string, string>();
  const root = (x: string): string => {
    while (parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  for (const e of an.edges) {
    for (const k of [e.u, e.v]) {
      vs.add(k);
      if (!parent.has(k)) parent.set(k, k);
    }
    const a = root(e.u);
    const b = root(e.v);
    if (a !== b) parent.set(a, b);
  }
  const groups = new Set([...vs].map(root)).size;
  return { lhs: vs.size - an.edges.length + an.faces.length, groups };
}

function sound(p: PlanScene, simpleOutlines = true) {
  const an = analysePlan(p);
  const e = euler(an);
  expect(e.lhs).toBe(e.groups);
  if (simpleOutlines)
    for (const r of an.rooms) if (r.polygon) expect(selfIntersects(r.polygon)).toBe(false);
  return an;
}

const pins = (at: [number, number]): RoomPin[] => [{ name: 'Room', at }];

describe('DS-016 bugs fixed in DS-014', () => {
  it('BUG-01: every overlapping opening pair is reported, whatever the array order', () => {
    let p = planFrom(rect(0, 0, 4_000, 3_000));
    for (const id of ['op1', 'op2', 'op3'])
      p = applyPlanCommand(p, {
        type: 'add_opening',
        opening: {
          id,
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
    const pairs = (q: PlanScene) =>
      validatePlan(q)
        .filter((f) => f.message === 'Two openings overlap on one wall.')
        .map((f) => f.element_ids.join('+'));
    expect(pairs(p)).toEqual(['op1+op2', 'op1+op3', 'op2+op3']);
    expect(pairs({ ...p, openings: [...p.openings].reverse() })).toEqual(pairs(p));
  });

  it('BUG-02 A: a wall 1 mm off another shares its pieces (Euler holds, outline simple)', () => {
    const p = planFrom(
      [...rect(0, 0, 3_000, 3_000), [3_000, 0, 3_001, 303], [2_997, 0, 2_998, 300]],
      pins([1_500, 1_500]),
    );
    const an = sound(p);
    expect(an.rooms[0]!.area_mm2).toBeCloseTo(8_999_550, 0);
    const ids = validatePlan(p).map((f) => f.rule_id);
    expect(ids).toContain('PL-GEO-02');
  });

  it('BUG-02 B: two walls fanning over the top wall still let the room close', () => {
    const p = planFrom(
      [...rect(0, 0, 3_000, 3_000), [0, 0, 300, -1], [0, 0, 303, 2]],
      pins([1_500, 1_500]),
    );
    const an = sound(p);
    expect(an.rooms[0]!.face).not.toBeNull();
    expect(an.rooms[0]!.area_mm2).toBeCloseTo(9_000_000, -2);
  });

  it('BUG-03: two labels in one area, the lower id wins whatever the rooms order', () => {
    const p = planFrom(rect(0, 0, 3_000, 3_000), [
      { name: 'A', at: [150, 150] },
      { name: 'B', at: [150, 150] },
      { name: 'C', at: [150, 150] },
    ]);
    const winner = (q: PlanScene) => analysePlan(q).rooms.find((r) => r.face !== null)!.room.id;
    expect(winner(p)).toBe('room1');
    expect(winner({ ...p, rooms: [...p.rooms].reverse() })).toBe('room1');
    // The output keeps plan order.
    const rev = { ...p, rooms: [...p.rooms].reverse() };
    expect(analysePlan(rev).rooms.map((r) => r.room.id)).toEqual(['room3', 'room2', 'room1']);
  });

  it('BUG-05: a junction 2 to 4 mm from a corner splits the wall it lies on', () => {
    const p = planFrom(
      [
        ...rect(0, 0, 3_000, 3_000),
        [2_999, 840, 1_121, 840],
        [2_700, 2_999, 2_700, 842],
        [2_997, 0, 2_998, 843],
        [736, 1_500, 2_264, 1_500],
        [1_118, 838, 1_882, 2_162],
        [1_882, 838, 1_118, 2_162],
      ],
      pins([150, 150]),
    );
    // The triangle under the X hangs off w5 by one piece (a bridge), so the room's outline
    // touches itself there by design; the graph is planar and the faces are the four expected.
    const an = sound(p, false);
    // The four expected faces (room, sliver beside w7, box east of w6, triangle), plus a 3 mm²
    // sliver at the w5 and w7 junction: that one is BUG-04's family and stays open.
    expect(an.faces.map((f) => Math.round(f.area_mm2)).sort((a, b) => a - b)).toEqual([
      3, 2_101, 251_130, 647_997, 8_098_769,
    ]);
    // The room no longer swallows the 648,000 mm² box east of w6 (nor the triangle).
    expect(an.rooms[0]!.area_mm2).toBeCloseTo(8_098_769, -1);
  });

  it('BUG-06: commands refuse positions beyond the 200 m sheet', () => {
    const p = planFrom(rect(0, 0, 4_000, 3_000));
    expect(() =>
      applyPlanCommand(p, { type: 'add_wall', a: { x: 0, y: 250_000 }, b: { x: 0, y: 0 } }),
    ).toThrow(new PlanCommandError('That is outside the sheet.'));
    expect(() =>
      applyPlanCommand(p, { type: 'move_node', id: 'n1', x_mm: 0, y_mm: 250_000 }),
    ).toThrow('That is outside the sheet.');
    expect(() =>
      applyPlanCommand(p, {
        type: 'set_wall_length',
        id: 'w1',
        length_mm: 250_000,
        keep: 'a',
        source: 'user',
      }),
    ).toThrow('That is outside the sheet.');
  });
});
