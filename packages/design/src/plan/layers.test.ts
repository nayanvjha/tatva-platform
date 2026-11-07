import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  applyPlanCommand,
  createBlankPlan,
  hitLayers,
  hittable,
  isLayerLocked,
  isLayerVisible,
  layerOfId,
  lockedLayerChange,
  type PlanCommand,
  PlanCommandError,
  runPlan,
  startPlanHistory,
  undoPlan,
} from './index';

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

const lock = (p: PlanScene, layer: string) =>
  applyPlanCommand(p, { type: 'set_layer', layer, locked: true });

function refused(p: PlanScene, c: PlanCommand, message: string) {
  let err: unknown = null;
  try {
    applyPlanCommand(p, c);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(PlanCommandError);
  expect((err as Error).message).toBe(message);
}

describe('layers (DS-029)', () => {
  it('set_layer is one history step and undoes cleanly', () => {
    const p = box();
    let h = runPlan(startPlanHistory(p), { type: 'set_layer', layer: 'rooms', visible: false });
    expect(h.past).toHaveLength(1);
    expect(isLayerVisible(h.present, 'rooms')).toBe(false);
    h = runPlan(h, { type: 'set_layer', layer: 'walls', locked: true });
    expect(h.past).toHaveLength(2);
    expect(isLayerLocked(h.present, 'walls')).toBe(true);
    expect(PlanScene.safeParse(h.present).success).toBe(true);
    h = undoPlan(h);
    expect(isLayerLocked(h.present, 'walls')).toBe(false);
    expect(isLayerVisible(h.present, 'rooms')).toBe(false);
    // Setting what is already set changes nothing and adds no step.
    expect(runPlan(h, { type: 'set_layer', layer: 'rooms', visible: false }).past).toHaveLength(1);
    expect(() => applyPlanCommand(p, { type: 'set_layer', layer: 'nope', visible: false })).toThrow(
      'No layer nope.',
    );
  });

  it('a layer is found by its system key or its id', () => {
    const p = box();
    const id = p.layers.find((l) => l.system_key === 'annotations')!.id;
    const q = applyPlanCommand(p, { type: 'set_layer', layer: id, locked: true });
    expect(isLayerLocked(q, 'annotations')).toBe(true);
  });

  it('commands on a locked layer throw, whatever sent them', () => {
    const p = box();
    const walls = lock(p, 'walls');
    refused(
      walls,
      { type: 'add_wall', a: { x: 0, y: 5_000 }, b: { x: 3_000, y: 5_000 } },
      'The walls layer is locked.',
    );
    refused(
      walls,
      { type: 'move_wall', id: p.walls[0]!.id, dx_mm: 0, dy_mm: 100 },
      'The walls layer is locked.',
    );
    refused(walls, { type: 'remove_wall', id: p.walls[0]!.id }, 'The walls layer is locked.');
    refused(
      walls,
      { type: 'move_room', id: p.rooms[0]!.id, dx_mm: 500, dy_mm: 0 },
      'The walls layer is locked.',
    );
    refused(
      lock(p, 'rooms'),
      { type: 'update_room', id: p.rooms[0]!.id, name: 'Study' },
      'The rooms layer is locked.',
    );
    refused(
      lock(p, 'openings'),
      {
        type: 'add_opening',
        opening: {
          wall_id: p.walls[0]!.id,
          kind: 'door',
          offset_mm: 2_000,
          width_mm: 900,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: 1,
        },
      },
      'The doors and windows layer is locked.',
    );
    refused(
      lock(p, 'annotations'),
      { type: 'add_annotation', text: 'Hi', at: { x_mm: 0, y_mm: 0 } },
      'The notes layer is locked.',
    );
    refused(
      lock(p, 'dimensions'),
      {
        type: 'add_dimension',
        a: { type: 'point', x_mm: 0, y_mm: 0 },
        b: { type: 'point', x_mm: 1_000, y_mm: 0 },
        offset_mm: 0,
      },
      'The dimensions layer is locked.',
    );
    refused(
      lock(p, 'underlay'),
      {
        type: 'set_underlay',
        underlay: {
          file_name: 'plan.png',
          width_px: 100,
          height_px: 100,
          mm_per_px: 10,
          calibrated: false,
          opacity: 0.5,
        },
      },
      'The plan image layer is locked.',
    );
  });

  it('other layers stay editable, and unlocking is always allowed', () => {
    const p = lock(box(), 'walls');
    const noted = applyPlanCommand(p, {
      type: 'add_annotation',
      text: 'Walls are fixed',
      at: { x_mm: 100, y_mm: 100 },
    });
    expect(noted.annotations).toHaveLength(1);
    const renamed = applyPlanCommand(p, { type: 'update_room', id: p.rooms[0]!.id, name: 'Den' });
    expect(renamed.rooms[0]!.name).toBe('Den');
    const open = applyPlanCommand(p, { type: 'set_layer', layer: 'walls', locked: false });
    expect(
      applyPlanCommand(open, { type: 'move_wall', id: p.walls[0]!.id, dx_mm: 0, dy_mm: 100 }).walls,
    ).toHaveLength(4);
  });

  it('reports the locked layer a change touched, and nothing when no layer is locked', () => {
    const p = box();
    const moved = applyPlanCommand(p, {
      type: 'move_wall',
      id: p.walls[0]!.id,
      dx_mm: 0,
      dy_mm: 100,
    });
    expect(lockedLayerChange(p, moved)).toBeNull();
    expect(lockedLayerChange(lock(p, 'walls'), { ...moved, layers: lock(p, 'walls').layers })).toBe(
      'Walls',
    );
  });

  it('hidden and locked layers are left out of hit tests', () => {
    const p = box();
    const items = [
      { kind: 'wall', id: p.walls[0]!.id },
      { kind: 'room', id: p.rooms[0]!.id },
      { kind: 'annotation', id: 'note1' },
    ];
    expect(hittable(p, items)).toEqual(items);
    const hidden = applyPlanCommand(p, { type: 'set_layer', layer: 'rooms', visible: false });
    expect(hitLayers(hidden).rooms).toBe(false);
    expect(hittable(hidden, items).map((x) => x.kind)).toEqual(['wall', 'annotation']);
    const locked = lock(p, 'walls');
    expect(hittable(locked, items).map((x) => x.kind)).toEqual(['room', 'annotation']);
    expect(layerOfId(p, p.walls[0]!.id)).toBe('walls');
    expect(layerOfId(p, p.rooms[0]!.id)).toBe('rooms');
    expect(layerOfId(p, 'missing')).toBeNull();
  });
});
