import type { PlanFinding, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from './analyse';
import { applyPlanCommand } from './commands';
import { comparePlans } from './compare';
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
