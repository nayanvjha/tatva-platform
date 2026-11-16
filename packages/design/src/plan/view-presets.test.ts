import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { applyPlanCommands } from './commands';
import { createBlankPlan } from './model';
import {
  type PresetCamera,
  type PresetResult,
  VIEW_PRESET_IDS,
  VIEW_PRESET_REASONS,
  viewPresets,
} from './view-presets';

/**
 * BF-100 test data: a living room 6,000 by 4,000 mm at the top of the sheet, a master bedroom and
 * "Bedroom 2" below it (3,000 by 3,500 mm each). Optional: a 1,000 mm main door in the living
 * room's top wall and a 1,500 mm window in its left wall.
 */
function home(opts: { door?: boolean; window?: boolean; facing?: PlanScene['facing'] } = {}) {
  let p = applyPlanCommands(createBlankPlan('Presets'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 6_000,
      h_mm: 4_000,
      name: 'Living room',
      room_type: 'living',
    },
    {
      type: 'add_rect_room',
      x_mm: 3_000,
      y_mm: 4_000,
      w_mm: 3_000,
      h_mm: 3_500,
      name: 'Bedroom 2',
      room_type: 'bedroom',
    },
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 4_000,
      w_mm: 3_000,
      h_mm: 3_500,
      name: 'Master bedroom',
      room_type: 'master_bedroom',
    },
  ]);
  const nodes = new Map(p.nodes.map((n) => [n.id, n]));
  const wallWhere = (pred: (a: { x: number; y: number }, b: { x: number; y: number }) => boolean) =>
    p.walls.find((w) => {
      const a = nodes.get(w.a)!;
      const b = nodes.get(w.b)!;
      return pred({ x: a.x_mm, y: a.y_mm }, { x: b.x_mm, y: b.y_mm });
    })!;
  if (opts.door) {
    const top = wallWhere((a, b) => a.y === 0 && b.y === 0);
    const len = Math.abs(nodes.get(top.b)!.x_mm - nodes.get(top.a)!.x_mm);
    p = applyPlanCommands(p, [
      {
        type: 'add_opening',
        opening: {
          wall_id: top.id,
          kind: 'door',
          offset_mm: len / 2 - 500,
          width_mm: 1_000,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: 1,
        },
      },
    ]);
  }
  if (opts.window) {
    const left = wallWhere((a, b) => a.x === 0 && b.x === 0 && Math.max(a.y, b.y) <= 4_000);
    p = applyPlanCommands(p, [
      {
        type: 'add_opening',
        opening: {
          wall_id: left.id,
          kind: 'window',
          offset_mm: 1_250,
          width_mm: 1_500,
          height_mm: 1_200,
          sill_mm: 900,
          swing: 'left',
          side: 1,
        },
      },
    ]);
  }
  if (opts.facing !== undefined)
    p = applyPlanCommands(p, [{ type: 'set_facing', facing: opts.facing }]);
  return p;
}

const cam = (r: PresetResult): PresetCamera => {
  if (!('camera' in r)) throw new Error(`unavailable: ${r.unavailable}`);
  return r.camera;
};

const finite = (c: PresetCamera) =>
  [
    c.yaw,
    c.pitch,
    c.distance ?? 0,
    c.target.x,
    c.target.y,
    c.target.z,
    c.eye?.x ?? 0,
    c.eye?.y ?? 0,
    c.eye?.z ?? 0,
  ].every(Number.isFinite);

/** Inside the house box (0 to 6 m by 0 to 7.5 m), with a small tolerance. */
const inside = (p: { x: number; z: number }) =>
  p.x > -0.01 && p.x < 6.01 && p.z > -0.01 && p.z < 7.51;

describe('3D view presets (BF-100)', () => {
  it('works out all five presets for a plan with facing, each finite and inside the plot', () => {
    const plan = home({ door: true, window: true, facing: 'north' });
    const v = viewPresets(plan, analysePlan(plan), 'north', 'imperial');
    for (const id of VIEW_PRESET_IDS) {
      const c = cam(v[id]);
      expect(finite(c), id).toBe(true);
      expect(inside(c.target), id).toBe(true);
      if (id !== 'front' && c.eye) expect(inside(c.eye), id).toBe(true);
    }
    // From above: an orbit about the middle, nearly straight down, far enough to fit the floor.
    const above = cam(v.above);
    expect(above.kind).toBe('orbit');
    expect(above.target.x).toBeCloseTo(3, 5);
    expect(above.target.z).toBeCloseTo(3.75, 5);
    expect(above.pitch).toBeGreaterThan(1.3);
    expect(above.distance!).toBeGreaterThanOrEqual(7.5);
    // Front: the top of the sheet faces north; the eye stands outside it at 1.6 m, looking in.
    const front = cam(v.front);
    expect(front.kind).toBe('walk');
    expect(front.eye!.y).toBeCloseTo(1.6, 5);
    expect(front.eye!.z).toBeLessThan(-3.9);
    expect(front.yaw).toBeCloseTo(0, 5);
    // Labels: every room with its size in feet.
    expect(v.labels.map((l) => l.name).sort()).toEqual([
      'Bedroom 2',
      'Living room',
      'Master bedroom',
    ]);
    expect(v.labels.find((l) => l.name === 'Living room')!.size).toBe('19 ft 8 in x 13 ft 1 in');
  });

  it('puts the front on the side the facing names, through the plan north', () => {
    const plan = home({ door: true, facing: 'north' });
    const south = cam(viewPresets(plan, analysePlan(plan), 'south', 'metric').front);
    expect(south.eye!.z).toBeGreaterThan(7.5 + 3.9);
    expect(Math.abs(Math.abs(south.yaw) - Math.PI)).toBeLessThan(1e-6);
    const east = cam(viewPresets(plan, analysePlan(plan), 'east', 'metric').front);
    expect(east.eye!.x).toBeGreaterThan(6 + 3.9);
  });

  it('uses the main entrance door for the front when the facing is unknown', () => {
    const plan = home({ door: true });
    const front = cam(viewPresets(plan, analysePlan(plan), null, 'imperial').front);
    expect(front.eye!.z).toBeLessThan(-3.9);
  });

  it('says why the front is unavailable with neither facing nor a main door', () => {
    const plan = home({ window: true });
    const v = viewPresets(plan, analysePlan(plan), null, 'imperial');
    expect(v.front).toEqual({ unavailable: VIEW_PRESET_REASONS.noFront });
    expect(VIEW_PRESET_REASONS.noFront).toBe(
      'Tell Tatva which way the front of the house faces to see the front view.',
    );
  });

  it('stands in the living room near the wall opposite its largest opening, looking back at it', () => {
    const plan = home({ door: true, window: true });
    const v = viewPresets(plan, analysePlan(plan), null, 'imperial');
    const living = v.living as { camera: PresetCamera; roomId?: string };
    const c = living.camera;
    expect(c.kind).toBe('walk');
    expect(c.eye!.y).toBeCloseTo(1.6, 5);
    // The window (1,500 mm) is wider than the door (1,000 mm): it is on the left wall.
    expect(c.eye!.x).toBeGreaterThan(5);
    expect(c.eye!.x).toBeLessThan(6);
    expect(c.yaw).toBeCloseTo(-Math.PI / 2, 5);
    expect(living.roomId).toBe(plan.rooms.find((r) => r.type === 'living')!.id);
  });

  it('says when there is no living room', () => {
    const plan = applyPlanCommands(createBlankPlan('No living'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 3_000,
        h_mm: 3_000,
        name: 'Study',
        room_type: 'study',
      },
    ]);
    const v = viewPresets(plan, analysePlan(plan), null, 'imperial');
    expect(v.living).toEqual({ unavailable: 'This design has no living room.' });
    expect(v.bedroom).toEqual({ unavailable: VIEW_PRESET_REASONS.noBedroom });
    expect(v.bedrooms).toEqual([]);
  });

  it('picks the master bedroom and lists every bedroom by name', () => {
    const plan = home({ door: true });
    const v = viewPresets(plan, analysePlan(plan), null, 'imperial');
    const master = plan.rooms.find((r) => r.type === 'master_bedroom')!;
    expect((v.bedroom as { roomId?: string }).roomId).toBe(master.id);
    expect(v.bedrooms.map((b) => b.name)).toEqual(['Bedroom 2', 'Master bedroom']);
    for (const b of v.bedrooms) expect(inside(b.camera.eye!)).toBe(true);
  });

  it('picks the first bedroom by name when there is no master bedroom', () => {
    const plan = applyPlanCommands(createBlankPlan('Beds'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 3_000,
        h_mm: 3_000,
        name: 'Bedroom 2',
        room_type: 'bedroom',
      },
      {
        type: 'add_rect_room',
        x_mm: 3_000,
        y_mm: 0,
        w_mm: 3_000,
        h_mm: 3_000,
        name: 'Bedroom 10',
        room_type: 'bedroom',
      },
      {
        type: 'add_rect_room',
        x_mm: 6_000,
        y_mm: 0,
        w_mm: 3_000,
        h_mm: 3_000,
        name: 'Bedroom 1',
        room_type: 'kids_bedroom',
      },
    ]);
    const v = viewPresets(plan, analysePlan(plan), null, 'metric');
    expect(v.bedrooms.map((b) => b.name)).toEqual(['Bedroom 1', 'Bedroom 2', 'Bedroom 10']);
    expect((v.bedroom as { roomId?: string }).roomId).toBe(
      plan.rooms.find((r) => r.name === 'Bedroom 1')!.id,
    );
  });

  it('walks from just inside the main door, looking in', () => {
    const plan = home({ door: true });
    const c = cam(viewPresets(plan, analysePlan(plan), null, 'imperial').walk);
    expect(c.kind).toBe('walk');
    expect(c.eye!.z).toBeCloseTo(0.8, 5);
    expect(Math.abs(c.eye!.x - 3)).toBeLessThan(1);
    expect(c.yaw).toBeCloseTo(0, 5);
  });

  it('makes every preset unavailable on an empty floor', () => {
    const plan = createBlankPlan('Empty');
    const v = viewPresets(plan, analysePlan(plan), 'east', 'imperial');
    for (const id of VIEW_PRESET_IDS)
      expect(v[id]).toEqual({ unavailable: 'This floor has no rooms yet.' });
    expect(v.labels).toEqual([]);
  });
});
