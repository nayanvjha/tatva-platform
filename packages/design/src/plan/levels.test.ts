import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { applyPlanCommand, PlanCommandError } from './commands';
import { groundBox, twoFloors, twoFloorsWithStair } from './fixtures/two-floor';
import {
  analyseLevels,
  copyLevelParts,
  focusLevel,
  levelBelow,
  levelDeletion,
  levelLabel,
  levelStackFindings,
  nextLevelElevation,
  suggestLevelName,
  withActiveLevel,
} from './levels';
import { planQuantities, planQuantitiesWholeHome, planSvg } from './outputs';
import { validatePlan } from './validate';

const valid = (p: unknown) => {
  const r = PlanScene.safeParse(p);
  return r.success ? 'ok' : r.error.issues.map((i) => i.message).join(' | ');
};

describe('levels (DS-015)', () => {
  it('adds an empty floor on top of the highest level, with the person height', () => {
    const p = applyPlanCommand(groundBox(), {
      type: 'add_level',
      name: 'First floor',
      height_mm: 3_200,
    });
    expect(valid(p)).toBe('ok');
    const l2 = p.levels.find((l) => l.id !== 'l1')!;
    expect(l2).toMatchObject({ name: 'First floor', order: 1, slab_mm: null, underlay: null });
    expect(l2.elevation.value_mm).toBe(3_000);
    expect(l2.elevation.provenance?.source).toBe('user');
    expect(l2.wall_height?.value_mm).toBe(3_200);
    expect(p.nodes.every((n) => n.level_id === 'l1')).toBe(true);
    expect(levelLabel(l2)).toBe('First floor, 3.0 m');
    expect(levelLabel(p.levels[0]!)).toBe('Ground floor, 0 m');
    expect(nextLevelElevation(p)).toBe(6_200);
    expect(suggestLevelName(p)).toBe('Second floor');
  });

  it('copies the outer walls only, with fresh ids and the same provenance', () => {
    const base = groundBox();
    const p = twoFloors('outline');
    expect(valid(p)).toBe('ok');
    const up = p.nodes.filter((n) => n.level_id === 'l2');
    expect(up).toHaveLength(4);
    const upWalls = p.walls.filter((w) => up.some((n) => n.id === w.a));
    expect(upWalls).toHaveLength(4);
    expect(upWalls.every((w) => w.kind === 'exterior')).toBe(true);
    expect(upWalls.map((w) => w.length)).toEqual(base.walls.map((w) => w.length));
    expect(p.openings).toHaveLength(base.openings.length);
    expect(p.rooms.filter((r) => r.level_id === 'l2')).toHaveLength(1);
    expect(p.rooms.find((r) => r.level_id === 'l2')!.name).toMatch(/^Room/);
  });

  it('copies everything with a deterministic id map', () => {
    const a = twoFloors('all');
    const b = twoFloors('all');
    expect(a).toEqual(b);
    expect(valid(a)).toBe('ok');
    const parts = copyLevelParts(groundBox(), 'l1', 'l9', 'all');
    expect([...parts.ids.entries()].slice(0, 3)).toEqual([
      ['n1', 'n5'],
      ['n2', 'n6'],
      ['n3', 'n7'],
    ]);
    const up = analysePlan(a, 'l2');
    expect(up.rooms).toHaveLength(1);
    expect(up.rooms[0]!.room.name).toBe('Living');
    expect(up.openings).toHaveLength(1);
    expect(up.rooms[0]!.net_area_mm2).toBe(analysePlan(a, 'l1').rooms[0]!.net_area_mm2);
  });

  it('refuses a seventh floor, a blank name and an out-of-range height', () => {
    let p = groundBox();
    for (let i = 0; i < 5; i++)
      p = applyPlanCommand(p, { type: 'add_level', name: `F${i}`, height_mm: 3_000 });
    expect(p.levels).toHaveLength(6);
    expect(() => applyPlanCommand(p, { type: 'add_level', name: 'X', height_mm: 3_000 })).toThrow(
      'A plan can hold up to 6 floors.',
    );
    expect(() =>
      applyPlanCommand(groundBox(), { type: 'add_level', name: ' ', height_mm: 3_000 }),
    ).toThrow('Give the floor a name.');
    expect(() =>
      applyPlanCommand(groundBox(), { type: 'add_level', name: 'X', height_mm: 9_000 }),
    ).toThrow(PlanCommandError);
    expect(() =>
      applyPlanCommand(groundBox(), {
        type: 'add_level',
        name: 'X',
        height_mm: 3_000,
        elevation_mm: -500,
      }),
    ).toThrow('A new floor goes above the Ground floor.');
  });

  it('renames and raises a level; keeping floors stacked moves the levels above', () => {
    let p = applyPlanCommand(twoFloors(), { type: 'rename_level', id: 'l2', name: 'Upper' });
    expect(p.levels.find((l) => l.id === 'l2')!.name).toBe('Upper');
    const loose = applyPlanCommand(p, { type: 'set_level_height', id: 'l1', height_mm: 3_300 });
    expect(loose.levels.find((l) => l.id === 'l2')!.elevation.value_mm).toBe(3_000);
    const lvl = levelStackFindings(loose);
    expect(lvl).toHaveLength(1);
    expect(lvl[0]).toMatchObject({ rule_id: 'PL-LVL-01', severity: 'warning', level_id: 'l2' });
    expect(lvl[0]!.message).toContain('300 mm inside the height');
    p = applyPlanCommand(p, {
      type: 'set_level_height',
      id: 'l1',
      height_mm: 3_300,
      keep_stacked: true,
    });
    expect(p.levels.find((l) => l.id === 'l2')!.elevation.value_mm).toBe(3_300);
    expect(levelStackFindings(p)).toEqual([]);
    const gap = applyPlanCommand(p, { type: 'set_level_elevation', id: 'l2', elevation_mm: 3_450 });
    expect(levelStackFindings(gap)[0]!.message).toContain('150 mm gap');
    expect(() =>
      applyPlanCommand(p, { type: 'set_level_elevation', id: 'l2', elevation_mm: 0 }),
    ).toThrow('cannot go down to the Ground floor');
  });

  it('PL-LVL-01 counts the upper slab when it is known', () => {
    const p = twoFloors();
    const withSlab = {
      ...p,
      levels: p.levels.map((l) =>
        l.id === 'l2' ? { ...l, slab_mm: 150, elevation: { ...l.elevation, value_mm: 3_150 } } : l,
      ),
    };
    expect(levelStackFindings(withSlab)).toEqual([]);
  });

  it('deletes a level; refuses the last one and a stair without cascade', () => {
    expect(() => applyPlanCommand(groundBox(), { type: 'delete_level', id: 'l1' })).toThrow(
      'A plan needs at least one floor.',
    );
    const s = twoFloorsWithStair();
    expect(() => applyPlanCommand(s, { type: 'delete_level', id: 'l2' })).toThrow(
      /A stair joins this floor/,
    );
    expect(levelDeletion(s, 'l2')).toMatchObject({ stairs: 1, voids: 1, rooms: 1, walls: 4 });
    const p = applyPlanCommand(s, { type: 'delete_level', id: 'l2', cascade: true });
    expect(valid(p)).toBe('ok');
    expect(p.levels).toHaveLength(1);
    expect(p.stairs).toEqual([]);
    expect(p.voids).toEqual([]);
    expect(p.nodes.every((n) => n.level_id === 'l1')).toBe(true);
    const plain = applyPlanCommand(twoFloors(), { type: 'delete_level', id: 'l2' });
    expect(plain.walls).toHaveLength(4);
  });

  it('focuses one level for the editor; a single-level plan is the same object', () => {
    const one = groundBox();
    expect(focusLevel(one, 'l1')).toBe(one);
    const p = twoFloorsWithStair();
    const v = focusLevel(p, 'l2');
    expect(v.levels.map((l) => l.id)).toEqual(['l2']);
    expect(v.nodes.every((n) => n.level_id === 'l2')).toBe(true);
    expect(v.stairs).toEqual([]);
    expect(v.voids).toHaveLength(1);
    expect(analysePlan(v).rooms[0]!.room.level_id).toBe('l2');
    expect(levelBelow(p, 'l2')!.id).toBe('l1');
    expect(levelBelow(p, 'l1')).toBeNull();
  });

  it('gives creating commands the active level when they name none', () => {
    const c = withActiveLevel({ type: 'add_wall', a: { x: 0, y: 0 }, b: { x: 1_000, y: 0 } }, 'l2');
    expect(c).toMatchObject({ level_id: 'l2' });
    const kept = withActiveLevel(
      { type: 'add_wall', a: { x: 0, y: 0 }, b: { x: 1_000, y: 0 }, level_id: 'l1' },
      'l2',
    );
    expect(kept).toMatchObject({ level_id: 'l1' });
    const other = { type: 'remove_wall' as const, id: 'w1' };
    expect(withActiveLevel(other, 'l2')).toBe(other);
  });

  it('single-level plans give exactly the PS-1 results (no level_id, no new findings)', () => {
    const p = groundBox();
    const findings = validatePlan(p);
    expect(findings.every((f) => !('level_id' in f))).toBe(true);
    expect(planQuantitiesWholeHome(p)).toEqual(planQuantities(p));
    expect(planSvg(p, { title: true })).not.toContain('class="stair');
    expect(analyseLevels(p).size).toBe(1);
  });

  it('quantities per level and for the whole home', () => {
    const p = twoFloorsWithStair();
    const g = planQuantities(p, undefined, 'l1');
    const u = planQuantities(p, undefined, 'l2');
    const all = planQuantitiesWholeHome(p);
    const q = (lines: typeof g, id: string) => lines.find((l) => l.id === id)!.quantity;
    expect(q(all, 'ext_wall')).toBeCloseTo(q(g, 'ext_wall') + q(u, 'ext_wall'), 2);
    expect(q(all, 'doors')).toBe(2);
    expect(q(g, 'stair_flights')).toBe(1);
    expect(q(g, 'stair_risers')).toBe(16);
    expect(q(g, 'stair_area')).toBe(3.75);
    expect(u.some((l) => l.id === 'stair_risers')).toBe(false);
    expect(all.filter((l) => l.id.startsWith('floor_'))).toHaveLength(2);
    expect(all.find((l) => l.id.startsWith('floor_'))!.item).toMatch(/^Ground floor, Living/);
    expect(all.find((l) => l.id === 'ext_wall')!.formula).toMatch(/^Sum over 2 floors/);
  });

  it('the SVG export names the level and draws its stair symbol', () => {
    const p = twoFloorsWithStair();
    const ground = planSvg(p, { title: true, levelId: 'l1' });
    expect(ground).toContain('Two floors: Ground floor');
    expect(ground).toContain('class="stair-cut"');
    expect(ground).toContain('>UP<');
    const first = planSvg(p, { title: true, levelId: 'l2' });
    expect(first).toContain('Two floors: First floor');
    expect(first).toContain('class="void"');
    expect(first).toContain('>DN<');
  });
});
