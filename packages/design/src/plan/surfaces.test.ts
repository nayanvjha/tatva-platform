import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { applyPlanCommand, applyPlanCommands } from './commands';
import { finishSchedule } from './finish-schedule';
import { createBlankPlan } from './model';
import { measureRoomSurfaces, resolveSurfaceFinish, surfaceAreas } from './surfaces';

/**
 * Scenario 2 W2.08: per-surface areas against hand calculations (rectangle, L-shaped and angled
 * rooms), opening subtraction, the dado split, unclosed rooms, and the finish commands' checks.
 */
const AT = '2026-11-29T10:00:00.000Z';
const H = 3_000;

/** A rectangle whose inside faces are `w` by `d` mm (walls of the default thickness). */
function insideRect(w: number, d: number): PlanScene {
  const probe = applyPlanCommand(createBlankPlan('Probe'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Probe',
    room_type: 'living',
  });
  const t = probe.walls[0]!.thickness_mm;
  expect(probe.walls.every((x) => x.thickness_mm === t)).toBe(true);
  return applyPlanCommands(createBlankPlan('Benchmark'), [
    { type: 'set_wall_height', value_mm: H, source: 'user' },
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: w + t,
      h_mm: d + t,
      name: 'Living',
      room_type: 'living',
    },
  ]);
}

const wallAlong = (p: PlanScene, y: number) => {
  const node = (id: string) => p.nodes.find((n) => n.id === id)!;
  return p.walls.find((w) => node(w.a).y_mm === y && node(w.b).y_mm === y)!.id;
};

/** AC-01: 4,000 by 3,000 inside, clear height 3,000, a door 900 x 2,100, a window 1,200 wide, sill 900, head 2,100. */
function benchmark(): PlanScene {
  let p = insideRect(4_000, 3_000);
  const ys = [...new Set(p.nodes.map((n) => n.y_mm))].sort((a, b) => a - b);
  p = applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: wallAlong(p, ys[0]!),
      kind: 'door',
      offset_mm: 1_000,
      width_mm: 900,
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'left',
      side: 1,
    },
  });
  return applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: wallAlong(p, ys[1]!),
      kind: 'window',
      offset_mm: 1_500,
      width_mm: 1_200,
      height_mm: 1_200,
      sill_mm: 900,
      swing: 'none',
      side: 1,
    },
  });
}

const walls = (p: PlanScene) => surfaceAreas(p)[0]!.surfaces.filter((s) => s.surface === 'wall');

describe('surfaceAreas (W2.08)', () => {
  it('matches the hand calculation on the benchmark room exactly (AC-01)', () => {
    const p = benchmark();
    const [room] = surfaceAreas(p);
    expect(room!.status).toBe('measured');
    expect(room!.clear_height_mm).toBe(3_000);
    const ws = walls(p);
    expect(ws).toHaveLength(4);
    const net = ws.reduce((s, w) => s + w.net_mm2, 0);
    expect(net).toBeCloseTo(42_000_000 - 1_890_000 - 1_440_000, 6);
    expect(ws.reduce((s, w) => s + w.gross_mm2, 0)).toBeCloseTo(42_000_000, 6);
    expect(ws.map((w) => Math.round(w.length_mm!)).sort()).toEqual(
      ['3000', '3000', '4000', '4000'].map(Number).sort(),
    );
    const floor = room!.surfaces.find((s) => s.surface === 'floor')!;
    expect(floor.net_mm2).toBeCloseTo(12_000_000, 6);
    expect(floor.net_mm2).toBe(analysePlan(p).rooms[0]!.net_area_mm2);
    expect(floor.skirting_mm).toBeCloseTo(14_000 - 900, 6);
    expect(room!.surfaces.find((s) => s.surface === 'ceiling')!.net_mm2).toBeCloseTo(12_000_000, 6);
    // Stable references, and the door and window sit on their own faces.
    expect(floor.surface_ref).toBe(`room:${room!.room.id}:floor`);
    for (const w of ws) expect(w.surface_ref).toBe(`room:${room!.room.id}:wall:${w.face_ref}`);
    expect(
      ws
        .filter((w) => w.openings_mm2 > 0)
        .map((w) => w.openings_mm2)
        .sort(),
    ).toEqual([1_440_000, 1_890_000]);
  });

  it('splits each face at the dado and keeps the total (opening parts under the dado line)', () => {
    let p = benchmark();
    const id = p.rooms[0]!.id;
    p = applyPlanCommand(p, {
      type: 'update_room',
      id,
      dado: { height_mm: 1_200, finish: 'paint-olive' },
    });
    const ws = walls(p);
    expect(ws).toHaveLength(8);
    const dado = ws.filter((w) => w.band === 'dado');
    // Under 1,200 mm: the door's 900 x 1,200 and the window's 1,200 x 300 (sill 900).
    expect(dado.reduce((s, w) => s + w.openings_mm2, 0)).toBeCloseTo(900 * 1_200 + 1_200 * 300, 6);
    expect(dado.reduce((s, w) => s + w.gross_mm2, 0)).toBeCloseTo(14_000 * 1_200, 6);
    expect(ws.reduce((s, w) => s + w.net_mm2, 0)).toBeCloseTo(38_670_000, 6);
    expect(dado[0]!.surface_ref).toMatch(/:dado$/);
    const sched = finishSchedule(p, { generated_at: AT });
    expect(
      sched.rooms[0]!.surfaces.filter((s) => s.band === 'dado').every(
        (s) => s.finish_id === 'paint-olive',
      ),
    ).toBe(true);
  });

  it('measures an L-shaped room: inside perimeter is the centre line less four wall thicknesses', () => {
    const t = 230;
    const pts = [
      [0, 0],
      [6_000, 0],
      [6_000, 3_000],
      [3_000, 3_000],
      [3_000, 5_000],
      [0, 5_000],
    ];
    let p = applyPlanCommand(createBlankPlan('L'), {
      type: 'set_wall_height',
      value_mm: H,
      source: 'user',
    });
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i]!;
      const [bx, by] = pts[(i + 1) % pts.length]!;
      p = applyPlanCommand(p, {
        type: 'add_wall',
        a: { x: ax!, y: ay! },
        b: { x: bx!, y: by! },
        thickness_mm: t,
        kind: 'interior',
      });
    }
    p = applyPlanCommand(p, {
      type: 'add_room',
      name: 'L room',
      room_type: 'living',
      x_mm: 1_000,
      y_mm: 1_000,
    });
    const ws = walls(p);
    const centre = 6_000 + 3_000 + 3_000 + 2_000 + 3_000 + 5_000;
    expect(ws.reduce((s, w) => s + w.length_mm!, 0)).toBeCloseTo(centre - 4 * t, 6);
    expect(ws.reduce((s, w) => s + w.net_mm2, 0)).toBeCloseTo((centre - 4 * t) * H, 4);
    expect(new Set(ws.map((w) => w.wall_id)).size).toBe(6);
  });

  it('measures an angled room the same as a square one', () => {
    const t = 230;
    const a = (30 * Math.PI) / 180;
    const rot = (x: number, y: number) => ({
      x: Math.round(x * Math.cos(a) - y * Math.sin(a)) + 10_000,
      y: Math.round(x * Math.sin(a) + y * Math.cos(a)) + 10_000,
    });
    const c = [rot(0, 0), rot(4_000, 0), rot(4_000, 3_000), rot(0, 3_000)];
    let p = applyPlanCommand(createBlankPlan('Angled'), {
      type: 'set_wall_height',
      value_mm: H,
      source: 'user',
    });
    for (let i = 0; i < 4; i++)
      p = applyPlanCommand(p, {
        type: 'add_wall',
        a: c[i]!,
        b: c[(i + 1) % 4]!,
        thickness_mm: t,
        kind: 'interior',
      });
    const mid = rot(2_000, 1_500);
    p = applyPlanCommand(p, {
      type: 'add_room',
      name: 'Angled',
      room_type: 'bedroom',
      x_mm: mid.x,
      y_mm: mid.y,
    });
    const ws = walls(p);
    expect(ws).toHaveLength(4);
    const inner = ws.reduce((s, w) => s + w.length_mm!, 0);
    expect(inner).toBeCloseTo(2 * (4_000 - t) + 2 * (3_000 - t), -1);
    expect(inner).toBeCloseTo(analysePlan(p).rooms[0]!.inner_perimeter_mm, 6);
  });

  it('keeps the floor and ceiling of a room with no inside outline (walls thicker than the room)', () => {
    const p = benchmark();
    const an = analysePlan(p);
    const r = an.rooms[0]!;
    // The engine's fallback shape for such a room: no inside outline, the approximate area.
    const approx = {
      ...r,
      inner_polygon: [],
      inner_holes: [],
      area_exact: false,
      net_area_mm2: 1_000_000,
    };
    const rs = measureRoomSurfaces(p, an, approx, []);
    expect(rs.surfaces.map((s) => s.surface)).toEqual(['floor', 'ceiling']);
    expect(rs.surfaces[0]!.net_mm2).toBe(1_000_000);
    expect(() => measureRoomSurfaces(p, an, { ...approx, area_exact: true }, [])).toThrow(
      /no finite outline/,
    );
  });

  it('lists an unclosed room as not closed with no area (AC-05)', () => {
    let p = applyPlanCommand(createBlankPlan('Open'), {
      type: 'add_wall',
      a: { x: 0, y: 0 },
      b: { x: 4_000, y: 0 },
    });
    p = applyPlanCommand(p, {
      type: 'add_room',
      name: 'Open',
      room_type: 'living',
      x_mm: 2_000,
      y_mm: 1_000,
    });
    const [room] = surfaceAreas(p);
    expect(room).toMatchObject({ status: 'not_closed', surfaces: [] });
    const sched = finishSchedule(p, { generated_at: AT });
    expect(sched.rooms[0]).toMatchObject({ status: 'not_closed', surfaces: [] });
    expect(sched.rooms[0]!.reason).toContain('do not close');
  });

  it('resolves a face finish, then the room finish, then the plan style', () => {
    let p = benchmark();
    const room = () => p.rooms[0]!;
    const face = walls(p)[0]!;
    const of = () => resolveSurfaceFinish(p, room(), face);
    expect(of()).toEqual({ finish_id: p.style.wall, from: 'style' });
    p = applyPlanCommand(p, {
      type: 'update_room',
      id: room().id,
      finishes: { wall: 'paint-ivory' },
    });
    expect(of()).toEqual({ finish_id: 'paint-ivory', from: 'room' });
    p = applyPlanCommand(p, {
      type: 'update_room',
      id: room().id,
      face_finishes: { [face.face_ref!]: 'paint-terracotta' },
    });
    expect(of()).toEqual({ finish_id: 'paint-terracotta', from: 'face' });
    const ceiling = surfaceAreas(p)[0]!.surfaces.find((s) => s.surface === 'ceiling')!;
    expect(resolveSurfaceFinish(p, room(), ceiling)).toEqual({ finish_id: null, from: 'none' });
    expect(
      finishSchedule(p, { generated_at: AT }).rooms[0]!.surfaces.find(
        (s) => s.surface === 'ceiling',
      ),
    ).toMatchObject({ finish_label: 'No finish chosen', finish_id: null });
  });
});

describe('finish commands (W2.08)', () => {
  it('refuses a paint on a floor and leaves the scene unchanged (AC-04)', () => {
    const p = benchmark();
    const id = p.rooms[0]!.id;
    expect(() =>
      applyPlanCommand(p, { type: 'update_room', id, finishes: { floor: 'paint-olive' } }),
    ).toThrow(/cannot be used on a floor/);
    expect(p.rooms[0]!.finishes).toBeNull();
    expect(() =>
      applyPlanCommand(p, {
        type: 'update_room',
        id,
        face_finishes: { [`${p.walls[0]!.id}:0`]: 'marble-white' },
      }),
    ).toThrow(/cannot be used on a wall/);
    expect(() =>
      applyPlanCommand(p, { type: 'update_room', id, face_finishes: { 'w404:0': 'paint-olive' } }),
    ).toThrow(/No wall face/);
  });

  it('refuses a dado at or above the clear height, or at 0', () => {
    const p = benchmark();
    const id = p.rooms[0]!.id;
    for (const height_mm of [0, 3_000, 3_500])
      expect(() =>
        applyPlanCommand(p, {
          type: 'update_room',
          id,
          dado: { height_mm, finish: 'paint-olive' },
        }),
      ).toThrow(/dado/);
  });

  it("removes a wall's face finishes with the wall, in the same command", () => {
    let p = benchmark();
    const w = p.walls[0]!.id;
    p = applyPlanCommand(p, {
      type: 'update_room',
      id: p.rooms[0]!.id,
      face_finishes: { [`${w}:0`]: 'paint-olive' },
    });
    expect(p.rooms[0]!.face_finishes).toEqual({ [`${w}:0`]: 'paint-olive' });
    const without = applyPlanCommand(p, { type: 'remove_wall', id: w });
    expect(without.rooms[0]!.face_finishes).toBeUndefined();
  });
});
