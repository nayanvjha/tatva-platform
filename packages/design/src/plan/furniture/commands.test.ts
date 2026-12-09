import type { PlanFinding, PlanScene } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { APART_DOORS, APART_HOUSE, buildRoomHouse } from '../__fixtures__/room-plans';
import { bedroomPlan, piece } from '../__fixtures__/furniture-plans';
import {
  applyPlanCommand,
  PlanCommandError,
  runPlan,
  startPlanHistory,
  undoPlan,
  type PlanCommand,
} from '../commands';
import { analysePlan } from '../analyse';
import { engineFindings, isHardFinding } from '../hard-checks';
import {
  deleteCommands,
  moveSelectionCommand,
  rotateSelectionCommand,
  selectOne,
} from '../selection';
import { applyLayerCommand } from '../layers';
import { checkLocks, lockFromRef } from '../locks';
import { createBlankPlan } from '../model';
import { fcOptions } from '../robustness/arbitraries';
import { validatePlan } from '../validate';
import { furnitureProblems } from './clearance';
import {
  FURNITURE_FIXED_SIZE_MESSAGE,
  FURNITURE_LOCKED_MESSAGE,
  FURNITURE_RESIZE_MAX_MM,
  FURNITURE_RESIZE_MIN_MM,
  FurnitureCommandError,
  nextQuarterTurn,
  placeFurniture,
} from './commands';
import { GENERIC_FURNITURE, genericFurniture } from './generic';

const AT = '2026-11-16T10:00:00.000Z';
const roomId = (p: PlanScene) => p.rooms[0]!.id;

function refused(plan: PlanScene, c: PlanCommand): FurnitureCommandError {
  try {
    applyPlanCommand(plan, c);
  } catch (e) {
    expect(e).toBeInstanceOf(FurnitureCommandError);
    return e as FurnitureCommandError;
  }
  throw new Error('not refused');
}

describe('BF-090 furniture commands', () => {
  it('adds a king-size bed against the longest free wall, inside the room and clear of the door', () => {
    const p = bedroomPlan();
    const next = applyPlanCommand(p, {
      type: 'add_furniture',
      key: 'bed_king',
      room_id: roomId(p),
    });
    expect(next.furniture).toHaveLength(1);
    const f = next.furniture[0]!;
    expect(f.item).toEqual({
      kind: 'generic',
      ref: 'bed_king',
      variant_ref: null,
      label: 'King-size bed',
    });
    expect(f.size.source).toBe('generic_standard');
    expect(f.rotation_deg).toBe(0);
    expect(f.y_mm).toBe(Math.round(57.5 + 1_025));
    const rules = furnitureProblems(next).map((x) => x.rule_id);
    expect(rules).not.toContain('PL-FURN-02');
    expect(rules).not.toContain('PL-FURN-03');
    expect(p.furniture).toHaveLength(0);
  });

  it('moves, turns and removes, each as one undo step', () => {
    const p = bedroomPlan();
    let h = startPlanHistory(p);
    h = runPlan(h, { type: 'add_furniture', key: 'bed_queen', room_id: roomId(p), id: 'f1' });
    const added = h.present;
    h = runPlan(h, { type: 'move_furniture', id: 'f1', by: { dx_mm: -50, dy_mm: 0 } });
    expect(h.present.furniture[0]!.x_mm).toBe(added.furniture[0]!.x_mm - 50);
    h = runPlan(h, { type: 'move_furniture', id: 'f1', to: { x_mm: 2_000, y_mm: 1_500 } });
    expect(h.present.furniture[0]).toMatchObject({ x_mm: 2_000, y_mm: 1_500 });
    h = runPlan(h, { type: 'rotate_furniture', id: 'f1', rotation_deg: 90 });
    expect(h.present.furniture[0]!.rotation_deg).toBe(90);
    h = runPlan(h, { type: 'remove_furniture', id: 'f1' });
    expect(h.present.furniture).toHaveLength(0);
    expect(h.past).toHaveLength(5);
    h = undoPlan(h);
    expect(h.present.furniture[0]!.rotation_deg).toBe(90);
    h = undoPlan(undoPlan(undoPlan(h)));
    expect(h.present).toBe(added);
    h = undoPlan(h);
    expect(h.present).toBe(p);
  });

  it('a turn beside a wall slides the piece back into the room', () => {
    const p = bedroomPlan(false);
    const next = applyPlanCommand(p, {
      type: 'add_furniture',
      key: 'bed_king',
      room_id: roomId(p),
      id: 'f1',
    });
    const turned = applyPlanCommand(next, {
      type: 'rotate_furniture',
      id: 'f1',
      rotation_deg: nextQuarterTurn(next.furniture[0]!.rotation_deg),
    });
    expect(furnitureProblems(turned).map((x) => x.rule_id)).not.toContain('PL-FURN-02');
  });

  it('refuses a move through a wall, leaving the plan unchanged', () => {
    const p = applyPlanCommand(bedroomPlan(), {
      type: 'add_furniture',
      key: 'bed_queen',
      room_id: roomId(bedroomPlan()),
      id: 'f1',
    });
    const e = refused(p, { type: 'move_furniture', id: 'f1', by: { dx_mm: 0, dy_mm: -500 } });
    expect(e.reason).toBe('no_space');
  });

  it('a locked piece refuses every change with the reason', () => {
    const p = {
      ...bedroomPlan(),
      furniture: [{ ...piece('bed_queen', 'f1', 2_000, 1_083), locked: true }],
    };
    for (const c of [
      { type: 'move_furniture', id: 'f1', by: { dx_mm: 50, dy_mm: 0 } },
      { type: 'rotate_furniture', id: 'f1', rotation_deg: 90 },
      { type: 'remove_furniture', id: 'f1' },
    ] as PlanCommand[]) {
      const e = refused(p, c);
      expect(e.reason).toBe('locked');
      expect(e.message).toBe(FURNITURE_LOCKED_MESSAGE);
    }
  });

  it('a room lock never blocks furniture in that room', () => {
    const p = bedroomPlan();
    const made = lockFromRef(p, { id: roomId(p) }, null, { id: 'lock-1', created_at: AT });
    expect(made.ok).toBe(true);
    const lock = made.ok ? made.lock : null!;
    const added = applyPlanCommand(p, {
      type: 'add_furniture',
      key: 'bed_queen',
      room_id: roomId(p),
      id: 'f1',
    });
    expect(checkLocks(p, added, [lock])).toEqual([]);
    const moved = applyPlanCommand(added, {
      type: 'move_furniture',
      id: 'f1',
      by: { dx_mm: -100, dy_mm: 0 },
    });
    expect(checkLocks(added, moved, [lock])).toEqual([]);
    const removed = applyPlanCommand(moved, { type: 'remove_furniture', id: 'f1' });
    expect(checkLocks(moved, removed, [lock])).toEqual([]);
  });

  it('respects the furniture layer lock', () => {
    const p = bedroomPlan();
    const layer = p.layers.find((l) => l.system_key === 'furniture')!;
    const locked = applyLayerCommand(p, { type: 'set_layer', layer: layer.id, locked: true });
    expect(() =>
      applyPlanCommand(locked, { type: 'add_furniture', key: 'bed_queen', room_id: roomId(p) }),
    ).toThrow(PlanCommandError);
  });

  it('fails with no_space or no_room and leaves the plan unchanged', () => {
    const small = applyPlanCommand(createBlankPlan('Tiny'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 1_200,
      h_mm: 1_200,
      name: 'Store',
      room_type: 'other',
    });
    const json = JSON.stringify(small);
    const e = refused(small, {
      type: 'add_furniture',
      key: 'wardrobe_3door',
      room_id: roomId(small),
    });
    expect(e.reason).toBe('no_space');
    expect(e.message).toBe(
      'There is not enough free floor in Store for a Three-door wardrobe. It needs 1500 x 600 mm plus walking space.',
    );
    expect(e.details).toMatchObject({
      room_name: 'Store',
      label: 'Three-door wardrobe',
      width_mm: 1_500,
    });
    expect(
      refused(small, { type: 'add_furniture', key: 'bed_king', room_id: 'r-none' }).reason,
    ).toBe('no_room');
    expect(JSON.stringify(small)).toBe(json);
    const place = placeFurniture(small, genericFurniture('wardrobe_3door')!, roomId(small));
    expect(place.ok).toBe(false);
  });

  it('a random furniture command on a random plan fails cleanly or keeps the piece inside and the hard checks', () => {
    const plans: PlanScene[] = [
      bedroomPlan(),
      buildRoomHouse(),
      buildRoomHouse(APART_HOUSE, APART_DOORS),
    ];
    const key = (f: PlanFinding) => `${f.rule_id}|${[...f.element_ids].sort().join(',')}`;
    const hard = (p: PlanScene) =>
      new Set([...validatePlan(p), ...engineFindings(p)].filter(isHardFinding).map(key));
    let ok = 0;
    fc.assert(
      fc.property(
        fc.record({
          plan: fc.nat(),
          room: fc.nat(),
          item: fc.nat(),
          op: fc.nat(),
          dx: fc.integer({ min: -3_000, max: 3_000 }),
          dy: fc.integer({ min: -3_000, max: 3_000 }),
          rot: fc.constantFrom(0 as const, 90 as const, 180 as const, 270 as const),
        }),
        (r) => {
          const base = plans[r.plan % plans.length]!;
          const room = base.rooms[r.room % base.rooms.length]!;
          const item = GENERIC_FURNITURE[r.item % GENERIC_FURNITURE.length]!;
          let plan = base;
          try {
            plan = applyPlanCommand(base, {
              type: 'add_furniture',
              key: item.key,
              room_id: room.id,
              id: 'fz',
            });
          } catch (e) {
            expect(e).toBeInstanceOf(PlanCommandError);
            return;
          }
          const ops: PlanCommand[] = [
            { type: 'move_furniture', id: 'fz', by: { dx_mm: r.dx, dy_mm: r.dy } },
            { type: 'rotate_furniture', id: 'fz', rotation_deg: r.rot },
            { type: 'remove_furniture', id: 'fz' },
            { type: 'move_furniture', id: 'fz', by: { dx_mm: 0, dy_mm: 0 } },
          ];
          const before = JSON.stringify(plan);
          let next = plan;
          try {
            next = applyPlanCommand(plan, ops[r.op % ops.length]!);
          } catch (e) {
            expect(e).toBeInstanceOf(PlanCommandError);
            expect(JSON.stringify(plan)).toBe(before);
            next = plan;
          }
          ok++;
          const wall = furnitureProblems(next).filter(
            (x) => x.rule_id === 'PL-FURN-02' && x.element_ids.includes('fz'),
          );
          expect(wall).toEqual([]);
          expect([...hard(next)].sort()).toEqual([...hard(base)].sort());
        },
      ),
      fcOptions(9090, 120),
    );
    expect(ok).toBeGreaterThan(10);
  });
});

describe('BF-090 selection helpers and the piece lock', () => {
  it('locks and unlocks a piece; arrows, quarter turns and Delete act on one selected piece', () => {
    const p = { ...bedroomPlan(), furniture: [piece('bed_queen', 'f1', 2_000, 1_083)] };
    const an = analysePlan(p);
    const sel = selectOne({ kind: 'furniture', id: 'f1' });
    expect(moveSelectionCommand(p, an, sel, -50, 0)).toEqual({
      type: 'move_furniture',
      id: 'f1',
      by: { dx_mm: -50, dy_mm: 0 },
    });
    expect(rotateSelectionCommand(p, an, sel, -1)).toEqual({
      type: 'rotate_furniture',
      id: 'f1',
      rotation_deg: 270,
    });
    expect(deleteCommands(p, sel)).toEqual([{ type: 'remove_furniture', id: 'f1' }]);
    const locked = applyPlanCommand(p, { type: 'set_furniture_lock', id: 'f1', locked: true });
    expect(locked.furniture[0]!.locked).toBe(true);
    expect(deleteCommands(locked, sel)).toEqual([]);
    const open = applyPlanCommand(locked, { type: 'set_furniture_lock', id: 'f1', locked: false });
    expect(open.furniture[0]!.locked).toBe(false);
  });
});

describe('MVP-T20 resize_furniture', () => {
  const placed = () => {
    let h = startPlanHistory(bedroomPlan());
    h = runPlan(h, {
      type: 'add_furniture',
      key: 'bed_queen',
      room_id: roomId(h.present),
      id: 'f1',
    });
    h = runPlan(h, { type: 'move_furniture', id: 'f1', to: { x_mm: 2_000, y_mm: 1_750 } });
    return h;
  };

  it("resizes about the same centre as one undo step, and the size becomes the person's own", () => {
    let h = placed();
    const before = h.present.furniture[0]!;
    h = runPlan(h, { type: 'resize_furniture', id: 'f1', width_mm: 1_400, depth_mm: 1_900 });
    const f = h.present.furniture[0]!;
    expect(f.size).toMatchObject({ width_mm: 1_400, depth_mm: 1_900, source: 'user' });
    expect(f.size.note).toBe('Resized on the plan');
    expect(f.size.height_mm).toBe(before.size.height_mm);
    expect({ x: f.x_mm, y: f.y_mm }).toEqual({ x: before.x_mm, y: before.y_mm });
    h = undoPlan(h);
    expect(h.present.furniture[0]).toEqual(before);
  });

  it('is no change when the size is the same', () => {
    const h = placed();
    const f = h.present.furniture[0]!;
    const same = applyPlanCommand(h.present, {
      type: 'resize_furniture',
      id: 'f1',
      width_mm: f.size.width_mm,
      depth_mm: f.size.depth_mm,
    });
    expect(same).toBe(h.present);
  });

  it('refuses a size outside the limits or not in whole millimetres', () => {
    const p = placed().present;
    for (const [w, d] of [
      [FURNITURE_RESIZE_MIN_MM - 1, 1_000],
      [1_000, FURNITURE_RESIZE_MAX_MM + 1],
      [1_000.5, 1_000],
      [Number.NaN, 1_000],
    ] as const) {
      const e = refused(p, { type: 'resize_furniture', id: 'f1', width_mm: w, depth_mm: d });
      expect(e.message).toMatch(/Width and depth go from 100 to 6000 mm/);
    }
  });

  it('refuses a size that would push the piece through a wall, and leaves the plan unchanged', () => {
    const p = placed().present;
    const e = refused(p, { type: 'resize_furniture', id: 'f1', width_mm: 5_000, depth_mm: 2_000 });
    expect(e.reason).toBe('no_space');
    expect(e.message).toMatch(/would go through a wall/);
  });

  it('keeps a catalogue product or a measured piece at its size, and a locked piece unchanged', () => {
    const p = placed().present;
    for (const source of ['catalogue_listed', 'site_verified'] as const) {
      const fixed: PlanScene = {
        ...p,
        furniture: p.furniture.map((f) => ({ ...f, size: { ...f.size, source } })),
      };
      const e = refused(fixed, {
        type: 'resize_furniture',
        id: 'f1',
        width_mm: 1_400,
        depth_mm: 1_900,
      });
      expect(e.message).toBe(FURNITURE_FIXED_SIZE_MESSAGE);
    }
    const locked = applyPlanCommand(p, { type: 'set_furniture_lock', id: 'f1', locked: true });
    expect(
      refused(locked, { type: 'resize_furniture', id: 'f1', width_mm: 1_400, depth_mm: 1_900 })
        .message,
    ).toBe(FURNITURE_LOCKED_MESSAGE);
  });

  it('resizing next to a wall slides the piece back into the room', () => {
    let h = placed();
    h = runPlan(h, { type: 'move_furniture', id: 'f1', to: { x_mm: 1_000, y_mm: 1_750 } });
    h = runPlan(h, { type: 'resize_furniture', id: 'f1', width_mm: 2_200, depth_mm: 2_000 });
    const f = h.present.furniture[0]!;
    expect(f.size.width_mm).toBe(2_200);
    // A 2200 mm bed centred 1000 mm from the outer face would cross the wall: it slid right.
    expect(f.x_mm).toBeGreaterThan(1_000);
  });
});
