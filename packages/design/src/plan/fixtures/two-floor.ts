import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommand, applyPlanCommands } from '../commands';
import { createBlankPlan } from '../model';

/**
 * DS-015 test fixtures: a ground floor box 8 m by 6 m with exterior walls and a front door, and a
 * first floor copied from it. The stair is straight, going up the sheet from (1000, 5500), 1 m
 * wide with 250 mm goings; with the default 3,000 mm floor height it gets 16 risers of 187.5 mm.
 */
export function groundBox(name = 'Two floors'): PlanScene {
  let p = applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
  p = applyPlanCommands(
    p,
    p.walls.map((w) => ({ type: 'set_wall' as const, id: w.id, kind: 'exterior' as const })),
  );
  const top = p.walls.find((w) => {
    const a = p.nodes.find((n) => n.id === w.a)!;
    const b = p.nodes.find((n) => n.id === w.b)!;
    return a.y_mm === 0 && b.y_mm === 0;
  })!;
  return applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: top.id,
      kind: 'door',
      offset_mm: 5_000,
      width_mm: 1_000,
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'left',
      side: 1,
    },
  });
}

export function twoFloors(copy: 'none' | 'outline' | 'all' = 'all'): PlanScene {
  return applyPlanCommand(groundBox(), {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy,
  });
}

export function twoFloorsWithStair(): PlanScene {
  return applyPlanCommand(twoFloors(), {
    type: 'add_stair',
    from_level_id: 'l1',
    x_mm: 1_000,
    y_mm: 5_500,
    rotation_deg: 0,
    width_mm: 1_000,
    going_mm: 250,
  });
}
