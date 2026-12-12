import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { BENCH_IE_ROOMS, buildBenchPlan } from '../bench-ie';
import { applyPlanCommands } from '../commands';
import { placeFurniture } from '../furniture/commands';
import { GENERIC_FURNITURE } from '../furniture/generic';
import { dropPlacement, familyAddCommands, familyLibrary, libraryFits } from './library';
import { PART_FAMILIES } from './commands';

describe('AHS-P05.10 furniture library families', () => {
  it('lists every family that has a generator, each on an existing generic piece', () => {
    const lib = familyLibrary();
    expect(lib.map((i) => i.family).sort()).toEqual([...PART_FAMILIES.keys()].sort());
    for (const i of lib) {
      expect(GENERIC_FURNITURE.some((g) => g.key === i.base)).toBe(true);
      expect(i.width_mm).toBeGreaterThan(0);
      expect(i.label).not.toMatch(/\bAI\b/);
    }
    // The desk starts from its generator's defaults (AHS-P04.1: 1200 x 600 x 740).
    const desk = lib.find((i) => i.family === 'desk')!;
    expect([desk.width_mm, desk.depth_mm, desk.height_mm]).toEqual([1200, 600, 740]);
  });

  it('"fits this space" equals placeFurniture success on every bench-ie-v0 room', () => {
    let rooms = 0;
    let fits = 0;
    for (const spec of BENCH_IE_ROOMS) {
      const plan = buildBenchPlan(spec);
      for (const level of plan.levels) {
        const an = analysePlan(plan, level.id);
        for (const room of plan.rooms.filter((r) => r.level_id === level.id)) {
          rooms += 1;
          for (const item of [...familyLibrary(), ...GENERIC_FURNITURE]) {
            const want = placeFurniture(plan, item, room.id, an).ok;
            const got = libraryFits(plan, item, room.id, an);
            expect(got, `${spec.id} ${room.name} ${item.label}`).toBe(want);
            if (got) fits += 1;
          }
        }
      }
    }
    expect(rooms).toBeGreaterThan(5);
    // Both answers occur, so the equality is not trivially all true or all false.
    expect(fits).toBeGreaterThan(0);
    expect(fits).toBeLessThan(rooms * (familyLibrary().length + GENERIC_FURNITURE.length));
  });

  it('adds a family as one add_furniture and one set_part_spec, placed where the engine said', () => {
    const plan = buildBenchPlan(BENCH_IE_ROOMS.find((s) => s.id === 'ie-02-large-living')!);
    const room = plan.rooms[0]!;
    const desk = familyLibrary().find((i) => i.family === 'desk')!;
    const at = placeFurniture(plan, desk, room.id);
    if (!at.ok) throw new Error('no spot');
    const { id, commands } = familyAddCommands(plan, desk, room.id, at);
    expect(commands.map((c) => c.type)).toEqual(['add_furniture', 'set_part_spec']);
    const next = applyPlanCommands(plan, commands);
    const piece = next.furniture.find((f) => f.id === id)!;
    expect(piece.part_spec?.family).toBe('desk');
    expect([piece.x_mm, piece.y_mm, piece.rotation_deg]).toEqual([
      at.x_mm,
      at.y_mm,
      at.rotation_deg,
    ]);
    expect([piece.size.width_mm, piece.size.depth_mm, piece.size.height_mm]).toEqual([
      1200, 600, 740,
    ]);
    expect(next.furniture).toHaveLength(plan.furniture.length + 1);
  });

  it('a drop takes the free spot nearest the point in the room under it, and refuses outside', () => {
    const plan = buildBenchPlan(BENCH_IE_ROOMS.find((s) => s.id === 'ie-02-large-living')!);
    const level = plan.levels[0]!.id;
    const desk = familyLibrary().find((i) => i.family === 'desk')!;
    const drop = dropPlacement(plan, desk, level, { x: 2_700, y: 600 });
    expect(drop?.room_id).toBe(plan.rooms[0]!.id);
    expect(drop?.at).toEqual(
      placeFurniture(plan, desk, plan.rooms[0]!.id, undefined, { near: { x: 2_700, y: 600 } }),
    );
    expect(dropPlacement(plan, desk, level, { x: -50_000, y: -50_000 })).toBeNull();
  });
});
