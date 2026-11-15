import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  placeDoorBetween,
} from '@tatva/design';

/**
 * BF-061 test data (used by the selected-thing card tests only). A kitchen and Bedroom 2 side by side (Tatva's estimate), a door between them and a window.
 * With `source: 'user'` every wall is a length the person gave, so a resize is held for
 * confirmation (BF-071's measured-length rule).
 */
export function cardPlan(source: 'ai_estimate' | 'user' = 'ai_estimate'): PlanScene {
  let p = applyPlanCommands(createBlankPlan('Card test'), [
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
      name: 'Bedroom 2',
      room_type: 'bedroom',
      source,
    },
  ]);
  const an = analysePlan(p);
  const [k, b] = [p.rooms[0]!, p.rooms[1]!];
  const door = placeDoorBetween(p, an, k, b, 'door');
  if (!door.ok) throw new Error(door.reason);
  p = applyPlanCommand(p, door.command);
  // A 1,200 mm window on Bedroom 2's top (north) wall.
  const top = p.walls.find((w) => {
    const a = p.nodes.find((n) => n.id === w.a)!;
    const z = p.nodes.find((n) => n.id === w.b)!;
    return a.y_mm === 0 && z.y_mm === 0 && Math.min(a.x_mm, z.x_mm) >= 4_000;
  })!;
  return applyPlanCommand(p, {
    type: 'add_opening',
    opening: {
      wall_id: top.id,
      kind: 'window',
      offset_mm: 1_800,
      width_mm: 1_200,
      height_mm: 1_200,
      sill_mm: 900,
      swing: 'none',
      side: 1,
    },
  });
}
