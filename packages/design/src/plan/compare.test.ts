import { PlanComparison, type PlanFinding, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { applyPlanCommand, applyPlanCommands } from './commands';
import { comparePlans, withPartSpecHashes } from './compare';
import { NL_TRIAL_STEPS } from './parts/__fixtures__/nl-trial-steps';
import { planWithTable } from './parts/__fixtures__/plan-with-table';
import { specHash } from './parts/spec-hash';
import { createBlankPlan } from './model';

/** DS-011 (BF-081): compare two plans by room id with the engine's own areas. */
function twoRooms(): PlanScene {
  let p = createBlankPlan('Compare');
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
  p = applyPlanCommand(p, {
    type: 'add_rect_room',
    x_mm: 3_000,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Living',
    room_type: 'living',
  });
  return p;
}

const finding = (rule_id: string, id: string): PlanFinding => ({
  rule_id,
  severity: 'warning',
  basis: 'guideline',
  message: 'm',
  element_ids: [id],
  source: null,
});

describe('comparePlans', () => {
  it('identical plans give no changes', () => {
    const p = twoRooms();
    const c = comparePlans(p, p);
    expect(c.rooms).toEqual({ added: [], removed: [], resized: [], renamed: [] });
    expect(c.totals.rooms_before).toBe(2);
    expect(c.totals.area_before_mm2).toBe(c.totals.area_after_mm2);
    expect(c.checks).toEqual({ only_before: [], only_after: [], unchanged: 0 });
  });

  it('reports one room added and one removed, with engine areas', () => {
    const a = twoRooms();
    const b = applyPlanCommand(a, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 3_000,
      w_mm: 2_000,
      h_mm: 2_000,
      name: 'Study',
      room_type: 'study',
    });
    const added = comparePlans(a, b);
    expect(added.rooms.added.map((r) => r.name)).toEqual(['Study']);
    const studyId = added.rooms.added[0]!.id;
    const g = analysePlan(b, b.levels[0]!.id).rooms.find((r) => r.room.id === studyId)!;
    expect(added.rooms.added[0]!.area_mm2).toBe(Math.round(g.net_area_mm2));
    expect(added.totals.rooms_after).toBe(3);
    const removed = comparePlans(b, a);
    expect(removed.rooms.removed.map((r) => r.name)).toEqual(['Study']);
  });

  it('a renamed room is reported as renamed', () => {
    const a = twoRooms();
    const room = a.rooms.find((r) => r.name === 'Bedroom')!;
    const b = applyPlanCommand(a, { type: 'update_room', id: room.id, name: 'Main bedroom' });
    expect(comparePlans(a, b).rooms.renamed).toEqual([
      { id: room.id, before: 'Bedroom', after: 'Main bedroom' },
    ]);
  });

  it('a moved wall resizes rooms with the right area deltas', () => {
    const a = twoRooms();
    // The shared wall sits at x = 3000; move every node there 500 mm to the right.
    let b = a;
    for (const n of a.nodes.filter((n) => n.x_mm === 3_000))
      b = applyPlanCommand(b, { type: 'move_node', id: n.id, x_mm: 3_500, y_mm: n.y_mm });
    const c = comparePlans(a, b);
    const names = c.rooms.resized.map((r) => r.name).sort();
    expect(names).toEqual(['Bedroom', 'Living']);
    const bed = c.rooms.resized.find((r) => r.name === 'Bedroom')!;
    expect(bed.area_after_mm2).toBeGreaterThan(bed.area_before_mm2);
    const living = c.rooms.resized.find((r) => r.name === 'Living')!;
    expect(living.area_after_mm2).toBeLessThan(living.area_before_mm2);
    const ga = analysePlan(b, b.levels[0]!.id).rooms.find((r) => r.room.id === bed.id)!;
    expect(bed.area_after_mm2).toBe(Math.round(ga.net_area_mm2));
  });

  it('a finding resolved and one introduced', () => {
    const p = twoRooms();
    const c = comparePlans(
      p,
      p,
      [finding('RM-01', 'r1'), finding('PL-GEO-01', 'w1')],
      [finding('PL-GEO-01', 'w1'), finding('PL-DOOR-01', 'o1')],
    );
    expect(c.checks.only_before).toEqual([{ rule_id: 'RM-01', target: 'r1' }]);
    expect(c.checks.only_after).toEqual([{ rule_id: 'PL-DOOR-01', target: 'o1' }]);
    expect(c.checks.unchanged).toBe(1);
  });
});

/**
 * AHS-P03.6: the part section, from `diffPartSpecs`. nl-trial step 1 against step 5: a drawer
 * added, the top's corners rounded (its shape) and raised, the legs higher and thinner.
 */
describe('comparePlans parts (AHS-P03.6)', () => {
  const steps = (n: number) => applyPlanCommands(planWithTable(), NL_TRIAL_STEPS.slice(0, n));

  it('plans without part specs have no parts key (older outputs unchanged)', () => {
    const p = twoRooms();
    expect('parts' in comparePlans(p, p)).toBe(false);
    expect('parts' in comparePlans(planWithTable(), planWithTable())).toBe(false);
  });

  it('step 1 against step 5 lists the drawer added, the top corners and height, and the legs', () => {
    const c = comparePlans(steps(1), steps(5));
    expect(PlanComparison.safeParse(c).success).toBe(true);
    expect(c.parts).toHaveLength(1);
    const [p] = c.parts!;
    expect(p).toMatchObject({
      object_id: 'table_1',
      label: 'Table',
      change: 'changed',
      family_before: 'table',
      family_after: 'table',
      family_version_before: 'table@1',
      family_version_after: 'table@1',
      spec_hash_before: null,
      spec_hash_after: null,
    });
    const row = (id: string) => p!.rows.find((r) => r.part_id === id)!;
    expect(row('drawer')).toMatchObject({ change: 'added', bbox_before: null });
    // Top: corner_radius declares no drive, so the rounding shows as `ops`; the height moves it.
    expect(row('top').fields).toEqual(expect.arrayContaining(['frame', 'ops']));
    expect(row('top').bbox_before).toEqual({ min: [0, 0, 425], max: [1200, 600, 450] });
    expect(row('top').bbox_after).toEqual({ min: [0, 0, 475], max: [1200, 600, 500] });
    expect(row('top').params_changed).toContain('table_height');
    for (const leg of ['leg_bl', 'leg_br', 'leg_fl', 'leg_fr']) {
      expect(row(leg).change).toBe('changed');
      expect(row(leg).params_changed).toEqual(
        expect.arrayContaining(['table_height', 'leg_section']),
      );
      expect(row(leg).bbox_after!.max[2]).toBe(475);
    }
  });

  it('compares specs by value, lists an added or removed spec, and fills the spec hashes', async () => {
    const a = steps(3);
    expect('parts' in comparePlans(a, structuredClone(a))).toBe(true);
    expect(comparePlans(a, structuredClone(a)).parts).toEqual([]);
    const none = planWithTable();
    expect(comparePlans(none, a).parts![0]).toMatchObject({
      change: 'added_spec',
      family_before: null,
      family_version_before: null,
    });
    expect(comparePlans(a, none).parts![0]!.change).toBe('removed_spec');
    expect(comparePlans(a, none).parts![0]!.rows.every((r) => r.change === 'removed')).toBe(true);
    const b = steps(5);
    const filled = await withPartSpecHashes(comparePlans(a, b), a, b);
    const [p] = filled.parts!;
    expect(p!.spec_hash_before).toBe(await specHash(a.furniture[0]!.part_spec!));
    expect(p!.spec_hash_after).toBe(await specHash(b.furniture[0]!.part_spec!));
    expect(p!.spec_hash_before).not.toBe(p!.spec_hash_after);
    const added = await withPartSpecHashes(comparePlans(none, a), none, a);
    expect(added.parts![0]!.spec_hash_before).toBeNull();
    expect(PlanComparison.safeParse(filled).success).toBe(true);
  });

  it('two versions with 10 modelled pieces compare fast (estimate: 20 ms budget)', () => {
    const many = (n: number) => {
      const base = steps(n);
      const t = base.furniture[0]!;
      return PlanScene.parse({
        ...base,
        furniture: Array.from({ length: 10 }, (_, i) => ({ ...t, id: `table_${i + 1}` })),
      });
    };
    const a = many(1);
    const b = many(5);
    const times: number[] = [];
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now();
      comparePlans(a, b);
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    expect(comparePlans(a, b).parts).toHaveLength(10);
    // Loose on shared CI machines; the measured figures are in the AHS-P03.6 report.
    expect(times[7]!).toBeLessThan(100);
  });
});
