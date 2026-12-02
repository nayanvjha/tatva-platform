import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan, roomGeom } from '../analyse';
import { BENCHMARK_HOME } from '../benchmark-home';
import { planBoq } from '../boq';
import { applyPlanCommand, createBlankPlan, PlanCommandError } from '../index';
import { ceilingFeatureProblem, insetRing } from '../ceiling';
import { surfaceAreas } from '../surfaces';
import { roomCeilingHeight } from '../view3d-extras';
import { RCP_NO_LIGHTING, rcpNotClosed, rcpOf, rcpSvg } from './rcp';

/** Scenario 2 W2.07: reflected ceiling plans and ceiling coves and drops (AC-01 to AC-04, AC-07, AC-08). */
function box(): { plan: PlanScene; t: number } {
  // Probe the default wall thickness, then size the walls so the inside faces are 4,000 by 3,000.
  const probe = applyPlanCommand(createBlankPlan('Probe'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 5_000,
    h_mm: 5_000,
    name: 'Probe',
    room_type: 'bedroom',
  });
  const t = probe.walls[0]!.thickness_mm;
  const plan = applyPlanCommand(createBlankPlan('Ceiling'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000 + t,
    h_mm: 3_000 + t,
    name: 'Master bedroom',
    room_type: 'master_bedroom',
  });
  return { plan, t };
}

const roomId = (p: PlanScene) => p.rooms[0]!.id;
const boqLines = (p: PlanScene) =>
  planBoq(p, { generated_at: '2026-12-02T00:00:00.000Z', units: 'metric' }).rooms.flatMap(
    (r) => r.lines,
  );
const cove = (p: PlanScene, offset = 300, depth = 150, finish: string | null = null) =>
  applyPlanCommand(p, {
    type: 'add_ceiling_feature',
    room_id: roomId(p),
    kind: 'cove',
    offset_mm: offset,
    depth_mm: depth,
    finish,
    id: 'cove1',
  });

describe('ceiling features', () => {
  it('the test room is 4,000 by 3,000 inside its wall faces', () => {
    const { plan } = box();
    const g = roomGeom(analysePlan(plan), roomId(plan))!;
    const xs = g.inner_polygon.map((p) => p.x);
    const ys = g.inner_polygon.map((p) => p.y);
    expect(Math.round(Math.max(...xs) - Math.min(...xs))).toBe(4_000);
    expect(Math.round(Math.max(...ys) - Math.min(...ys))).toBe(3_000);
  });

  it('AC-01: the cove running length is the inside outline set in by 300 mm, to the mm', () => {
    const p = cove(box().plan);
    // By hand: (4,000 - 600) + (3,000 - 600), twice = 11,600 mm.
    const line = boqLines(p).find((l) => l.id.endsWith(':ceiling:cove1'))!;
    expect(line.item).toMatch(/^Cove running length/);
    expect(line.quantity).toBe(11.6);
    expect(line.unit).toBe('running_m');
    const d = rcpOf(p, p.levels[0]!.id)!;
    expect(d.rooms[0]!.features[0]!.cove_length_mm).toBe(11_600);
  });

  it('a drop is measured by its panel area', () => {
    const p = applyPlanCommand(box().plan, {
      type: 'add_ceiling_feature',
      room_id: roomId(box().plan),
      kind: 'drop',
      offset_mm: 500,
      depth_mm: 100,
      id: 'drop1',
    });
    const d = rcpOf(p, p.levels[0]!.id)!;
    expect(d.rooms[0]!.features[0]!.area_mm2).toBe(3_000 * 2_000);
    const line = boqLines(p).find((l) => l.id.endsWith(':ceiling:drop1'))!;
    expect(line.item).toMatch(/^Drop ceiling area/);
    expect(line.quantity).toBe(6);
  });

  it('AC-03: a depth that brings the ceiling to a door head is refused, naming the head', () => {
    let p = box().plan;
    p = applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id: p.walls[0]!.id,
        kind: 'door',
        offset_mm: 1_500,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const H = roomCeilingHeight(p, roomId(p));
    const before = JSON.stringify(p);
    expect(() => cove(p, 300, H - 2_100)).toThrow(PlanCommandError);
    expect(() => cove(p, 300, H - 2_100)).toThrow(/door head at 2,100 mm/);
    expect(JSON.stringify(p)).toBe(before);
    expect(() => cove(p, 300, H - 2_150)).not.toThrow();
  });

  it('AC-04: an offset of half the least width or more is refused and nothing is saved', () => {
    const p = box().plan;
    expect(() => cove(p, 1_500)).toThrow(/least inside width \(1,500 mm\)/);
    expect(() => cove(p, 1_600)).toThrow(PlanCommandError);
    expect(p.rooms[0]!.ceiling_features).toBeUndefined();
    expect(insetRing(roomGeom(analysePlan(p), roomId(p))!.inner_polygon, 1_499)).not.toBeNull();
  });

  it('a finish must be one allowed on a ceiling', () => {
    const p = box().plan;
    const room = p.rooms[0]!;
    expect(
      ceilingFeatureProblem(p, room, {
        kind: 'cove',
        offset_mm: 300,
        depth_mm: 150,
        finish: 'no-such',
      }),
    ).toBe('That finish cannot be used on a ceiling.');
  });

  it('AC-08: removing the room removes its cove; the scene parses with no orphan', () => {
    const p = cove(box().plan);
    expect(p.rooms[0]!.ceiling_features).toHaveLength(1);
    const gone = applyPlanCommand(p, { type: 'remove_room', id: roomId(p) });
    expect(PlanScene.parse(gone).rooms).toHaveLength(0);
    expect(JSON.stringify(gone)).not.toContain('cove1');
    // Undo is the earlier scene, which still holds both.
    expect(PlanScene.parse(p).rooms[0]!.ceiling_features![0]!.id).toBe('cove1');
    const removed = applyPlanCommand(p, {
      type: 'remove_ceiling_feature',
      room_id: roomId(p),
      id: 'cove1',
    });
    expect(removed.rooms[0]!.ceiling_features).toBeUndefined();
  });

  it('a room without ceiling features parses as before', () => {
    const p = box().plan;
    expect('ceiling_features' in p.rooms[0]!).toBe(false);
    expect(PlanScene.safeParse(p).success).toBe(true);
  });
});

describe('reflected ceiling plan', () => {
  it('AC-02: every closed room on the benchmark ground level has an outline and its CH tag', () => {
    const level = BENCHMARK_HOME.levels[0]!.id;
    const d = rcpOf(BENCHMARK_HOME, level)!;
    const closed = d.rooms.filter((r) => r.closed);
    expect(closed.length).toBeGreaterThan(3);
    const svg = rcpSvg(d);
    for (const r of closed) {
      expect(r.outline.length).toBeGreaterThanOrEqual(3);
      expect(r.height_mm).toBe(roomCeilingHeight(BENCHMARK_HOME, r.id));
      expect(svg).toContain(`CH ${r.height_mm.toLocaleString('en-IN')}`);
      expect(svg).toContain(`data-room="${r.id}"`);
    }
  });

  it('RCP ceiling areas equal the W2.08 ceiling surface areas on the benchmark home', () => {
    const level = BENCHMARK_HOME.levels[0]!.id;
    const d = rcpOf(BENCHMARK_HOME, level)!;
    const areas = surfaceAreas(BENCHMARK_HOME);
    for (const r of d.rooms.filter((x) => x.closed)) {
      const rs = areas.find((x) => x.room.id === r.id)!;
      const ceiling = rs.surfaces.find((s) => s.surface === 'ceiling')!;
      expect(r.area_mm2).toBe(Math.round(ceiling.net_mm2));
    }
  });

  it('AC-07: the legend says lighting points are not modelled and no fixture is drawn', () => {
    const p = cove(box().plan);
    const svg = rcpSvg(rcpOf(p, p.levels[0]!.id)!);
    expect(svg).toContain(RCP_NO_LIGHTING);
    expect(svg).not.toMatch(/class="(light|fixture)/);
    expect(svg).toContain('class="cove"');
    expect(svg).toContain('Reflected ceiling plan, seen from below');
  });

  it('mirrors the plan left to right as seen from below', () => {
    const p = cove(box().plan);
    const d = rcpOf(p, p.levels[0]!.id)!;
    const xs = d.rooms[0]!.outline.map((q) => q.x);
    const svg = rcpSvg(d);
    const first = d.rooms[0]!.outline[0]!;
    const mirrored = Math.max(...xs) - (first.x - Math.min(...xs));
    expect(svg).toContain(`M${mirrored} ${first.y}`);
  });

  it('an unclosed room shows no outline and a note', () => {
    let p = box().plan;
    p = applyPlanCommand(p, { type: 'remove_wall', id: p.walls[0]!.id });
    const d = rcpOf(p, p.levels[0]!.id)!;
    expect(d.rooms[0]!.closed).toBe(false);
    expect(d.notes).toContain(rcpNotClosed('Master bedroom'));
    expect(rcpSvg(d)).not.toContain('class="ceiling"');
  });

  it('escapes room names in the SVG', () => {
    const p = applyPlanCommand(box().plan, {
      type: 'update_room',
      id: roomId(box().plan),
      name: '<b>Bed & "Study"</b>',
    });
    const svg = rcpSvg(rcpOf(p, p.levels[0]!.id)!);
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;Bed &amp; &quot;Study&quot;&lt;/b&gt;');
  });

  it('answers null for an unknown level', () => {
    expect(rcpOf(BENCHMARK_HOME, 'nope')).toBeNull();
  });
});
