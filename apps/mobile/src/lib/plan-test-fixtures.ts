import type { PlanDetail, PlanScene, PlanSource } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  DEFAULT_BRIEF,
  placeDoorBetween,
  validatePlan,
} from '@tatva/design';

/**
 * BF-151 test data: a small home (Kitchen, Bedroom 1, Bedroom 2, Living room) with a door and a
 * window, facing north, Vastu on in the brief. Every wall length has the one `source` given
 * (Tatva's estimate by default).
 */
export function homePlan(
  source: Extract<PlanSource, 'ai_estimate' | 'user'> = 'ai_estimate',
): PlanScene {
  let p = applyPlanCommands(createBlankPlan('Our home'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_600,
      name: 'Kitchen',
      room_type: 'kitchen',
      source,
    },
    {
      type: 'add_rect_room',
      x_mm: 4_000,
      y_mm: 0,
      w_mm: 3_600,
      h_mm: 3_600,
      name: 'Bedroom 1',
      room_type: 'bedroom',
      source,
    },
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 3_600,
      w_mm: 3_600,
      h_mm: 3_000,
      name: 'Bedroom 2',
      room_type: 'bedroom',
      source,
    },
    {
      type: 'add_rect_room',
      x_mm: 3_600,
      y_mm: 3_600,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Living room',
      room_type: 'living',
      source,
    },
  ]);
  const an = analysePlan(p);
  const door = placeDoorBetween(p, an, p.rooms[0]!, p.rooms[1]!, 'door');
  if (!door.ok) throw new Error(door.reason);
  p = applyPlanCommand(p, door.command);
  // A 1,200 mm window on the kitchen's top (north) wall.
  const top = p.walls.find((w) => {
    const a = p.nodes.find((n) => n.id === w.a)!;
    const z = p.nodes.find((n) => n.id === w.b)!;
    return a.y_mm === 0 && z.y_mm === 0 && Math.max(a.x_mm, z.x_mm) <= 4_000;
  })!;
  p = applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: top.id,
      kind: 'window',
      offset_mm: 2_000,
      width_mm: 1_200,
      height_mm: 1_200,
      sill_mm: 900,
      swing: 'none',
      side: 1,
    },
  });
  return { ...p, facing: 'north', brief: { ...DEFAULT_BRIEF, vastu: true } };
}

export const PLAN_ID = '00000000-0000-4000-8000-0000000b1510';
export const PROJECT_ID = '00000000-0000-4000-8000-0000000b1511';
export const AT = '2026-11-16T08:00:00.000Z';

export function homeDetail(scene: PlanScene = homePlan()): PlanDetail {
  return {
    id: PLAN_ID,
    title: 'Our home',
    current_version: 3,
    status: 'rule_checked',
    errors: 0,
    warnings: 1,
    updated_at: AT,
    project_id: PROJECT_ID,
    scene,
    findings: validatePlan(scene),
    ladder: [],
    my_role: 'owner',
  };
}
