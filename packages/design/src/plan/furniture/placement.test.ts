import { PlanScene, type PlanToolCall, type RoomType } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from '../commands';
import { createBlankPlan } from '../model';
import { BENCH_IE_ROOMS, runBenchIe } from '../bench-ie';
import { checkToolStep } from '../tool-step';
import { validatePlan } from '../validate';
import { furnitureBoxes } from './boxes';
import { GENERIC_ESTIMATE_LABEL, genericFurniture, genericSizeLine } from './generic';
import { furnitureBadge } from './kinds';
import {
  furnishPlacement,
  parsePlacementConfig,
  PLACEMENT_OFF,
  placementOn,
  placementOptions,
  SANITARY_ESTIMATE_LINE,
} from './placement';
import { furnitureToolCommands } from './tool-ops';

const plan = (type: RoomType, w: number, h: number): PlanScene =>
  applyPlanCommands(createBlankPlan('P'), [
    { type: 'add_rect_room', x_mm: 0, y_mm: 0, w_mm: w, h_mm: h, name: 'R', room_type: type },
  ]);
const call = (name: string, args: Record<string, unknown>) =>
  ({ name, args }) as Parameters<typeof furnitureToolCommands>[0];
const ALL = parsePlacementConfig('clearance,free_standing,bathroom_set');

describe('IE-M1c/d/e placement config (PLAN_STUDIO_PLACEMENT)', () => {
  it('parses the comma list; unset, empty and unknown names are all off', () => {
    expect(parsePlacementConfig(undefined)).toEqual(PLACEMENT_OFF);
    expect(parsePlacementConfig('')).toEqual(PLACEMENT_OFF);
    expect(parsePlacementConfig('on,yes')).toEqual(PLACEMENT_OFF);
    expect(ALL).toEqual({ clearance: true, free_standing: true, bathroom_set: true });
    expect(parsePlacementConfig(' Clearance , bathroom_set ')).toEqual({
      clearance: true,
      free_standing: false,
      bathroom_set: true,
    });
    expect(placementOn(PLACEMENT_OFF)).toBe(false);
    expect(placementOn(ALL)).toBe(true);
  });

  it('free_standing needs clearance (IE-M1d needs IE-M1c)', () => {
    expect(parsePlacementConfig('free_standing').free_standing).toBe(false);
    expect(furnishPlacement(parsePlacementConfig('free_standing'))).toEqual({});
    expect(furnishPlacement(ALL)).toEqual({
      preferClearance: true,
      freeStanding: true,
      sanitary: true,
    });
  });

  it('never moves a piece asked for against a wall off the walls, and leaves "near" alone', () => {
    const build = () => ({}) as never;
    const against = placementOptions(ALL, build, 'dining_set', { against: { x: 0, y: -1 } });
    expect(against.preferClearance).toBe(build);
    expect(against.freeStanding).toBeUndefined();
    expect(placementOptions(ALL, build, 'dining_set', { near: { x: 0, y: 0 } })).toEqual({
      near: { x: 0, y: 0 },
    });
    expect(placementOptions(PLACEMENT_OFF, build, 'dining_set')).toEqual({});
  });

  it('place_furniture: off keeps the old spot; clearance picks a spot with walking space', () => {
    const p = plan('bedroom', 3_600, 3_300);
    const c = call('place_furniture', { item: 'bed_double', room: { name: 'R' } });
    const off = furnitureToolCommands(c, p, 'add a double bed');
    const none = furnitureToolCommands(c, p, 'add a double bed', { placement: PLACEMENT_OFF });
    const on = furnitureToolCommands(c, p, 'add a double bed', { placement: ALL });
    expect(off.ok && none.ok && on.ok).toBe(true);
    if (!off.ok || !none.ok || !on.ok) return;
    expect(none.commands).toEqual(off.commands);
    expect(on.commands).not.toEqual(off.commands);
  });

  it('place_furniture: a dining table may stand away from the walls only with free_standing', () => {
    const p = plan('dining', 3_600, 3_600);
    const c = call('place_furniture', { item: 'dining_6', room: { name: 'R' } });
    const at = (r: ReturnType<typeof furnitureToolCommands>) =>
      r.ok ? (r.commands[0] as { at: { x_mm: number; y_mm: number } }).at : null;
    const clearanceOnly = at(
      furnitureToolCommands(c, p, 'add a dining table', {
        placement: parsePlacementConfig('clearance'),
      }),
    );
    const free = at(furnitureToolCommands(c, p, 'add a dining table', { placement: ALL }));
    expect(clearanceOnly).toEqual({ x_mm: 2_628, y_mm: 508, rotation_deg: 0 });
    expect(free).toEqual({ x_mm: 1_800, y_mm: 1_800, rotation_deg: 0 });
  });

  it('furnish_room: a bathroom has no set when off, and a labelled estimate set when on', () => {
    const p = plan('bathroom', 2_400, 1_800);
    const c = call('furnish_room', { room: { name: 'R' }, style: 'standard' });
    const off = furnitureToolCommands(c, p, 'furnish the bathroom');
    expect(off.ok).toBe(false);
    const on = furnitureToolCommands(c, p, 'furnish the bathroom', { placement: ALL });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    expect(on.commands.length).toBeGreaterThan(0);
    expect(on.pieces).toContain(SANITARY_ESTIMATE_LINE);
    expect(SANITARY_ESTIMATE_LINE).toMatch(/estimate/);
  });

  it('checkToolStep passes the config through', () => {
    const p = plan('bathroom', 2_400, 1_800);
    const c = { name: 'furnish_room', args: { room: { name: 'R' }, style: 'standard' } };
    expect(checkToolStep(c as PlanToolCall, p, 'furnish the bathroom').ok).toBe(false);
    const on = checkToolStep(c, p, 'furnish the bathroom', { placement: ALL });
    expect(on.ok).toBe(true);
  });

  it('move_furniture to a room uses the rules and leaves the piece itself out', () => {
    const p0 = applyPlanCommands(createBlankPlan('P'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 3_600,
        h_mm: 3_300,
        name: 'A',
        room_type: 'bedroom',
      },
      {
        type: 'add_rect_room',
        x_mm: 3_600,
        y_mm: 0,
        w_mm: 3_600,
        h_mm: 3_300,
        name: 'B',
        room_type: 'bedroom',
      },
    ]);
    const put = furnitureToolCommands(
      call('place_furniture', { item: 'bed_double', room: { name: 'A' } }),
      p0,
      'add a double bed',
    );
    expect(put.ok).toBe(true);
    if (!put.ok) return;
    const p = applyPlanCommands(p0, put.commands);
    const id = p.furniture[0]!.id;
    const mv = call('move_furniture', { piece: { id }, to: { room: { name: 'B' } } });
    const off = furnitureToolCommands(mv, p, 'move the bed to B');
    const on = furnitureToolCommands(mv, p, 'move the bed to B', { placement: ALL });
    expect(off.ok && on.ok).toBe(true);
    if (!off.ok || !on.ok) return;
    expect(on.commands).not.toEqual(off.commands);
    expect(applyPlanCommands(p, on.commands).furniture).toHaveLength(1);
  });

  it('bench-ie through the config: warnings 7 to 6 to 4, 34 of 34 placed, no overlaps; the bathroom set adds its pieces', () => {
    const run = (env: string) =>
      runBenchIe(BENCH_IE_ROOMS, furnishPlacement(parsePlacementConfig(env))).summary;
    const off = run('');
    const c = run('clearance');
    const cf = run('clearance,free_standing');
    const all = run('clearance,free_standing,bathroom_set');
    expect(off.findings_after_furnish_total).toEqual({ 'PL-FURN-04 warning': 7 });
    expect(c.findings_after_furnish_total).toEqual({ 'PL-FURN-04 warning': 6 });
    expect(cf.findings_after_furnish_total).toEqual({ 'PL-FURN-04 warning': 4 });
    expect([off, c, cf].map((x) => `${x.pieces_placed} of ${x.pieces_requested}`)).toEqual([
      '34 of 34',
      '34 of 34',
      '34 of 34',
    ]);
    // Only walking-space warnings, never an overlap (PL-FURN-01 to 03), with every rule on.
    expect(all.findings_after_furnish_total).toEqual({ 'PL-FURN-04 warning': 4 });
    expect(all.pieces_placed).toBe(all.pieces_requested);
    expect(all.pieces_placed).toBeGreaterThan(off.pieces_placed);
    expect(all.rooms_without_a_set).toEqual([]);
  });

  it('a furnished bathroom saves, draws in 3D and labels every fixture as an estimate', () => {
    const p = plan('bathroom', 2_400, 1_800);
    const r = furnitureToolCommands(
      call('furnish_room', { room: { name: 'R' }, style: 'standard' }),
      p,
      'furnish the bathroom',
      { placement: ALL },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = applyPlanCommands(p, r.commands);
    expect(after.furniture.map((f) => f.category).sort()).toEqual(['shower', 'vanity', 'wc']);
    // The stored plan passes the same schema the local and account saves check.
    expect(PlanScene.safeParse(after).success).toBe(true);
    expect(validatePlan(after).filter((f) => f.severity === 'error')).toEqual([]);
    expect(furnitureBoxes(after)).toHaveLength(3);
    for (const f of after.furniture) {
      expect(furnitureBadge(f)).toBe('Generic, not a real product');
      // The piece's own panel line (FurniturePanels: genericSizeLine of the generic item).
      const item = genericFurniture(f.item.ref);
      expect(item).toBeDefined();
      expect(genericSizeLine(item!)).toContain(GENERIC_ESTIMATE_LABEL);
    }
  });
});
