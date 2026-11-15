import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import { applyPlanCommands } from '../commands';
import { genericPiece } from '../furniture/commands';
import { genericFurniture } from '../furniture/generic';
import { createBlankPlan } from '../model';

/** BF-090 test data: one 4,000 x 3,500 mm bedroom (centre lines) with a door on the south wall. */
export function bedroomPlan(withDoor = true): PlanScene {
  let p = applyPlanCommands(createBlankPlan('Furniture'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_500,
      name: 'Bedroom 1',
      room_type: 'bedroom',
    },
  ]);
  if (withDoor) {
    const nodes = new Map(p.nodes.map((n) => [n.id, n]));
    const south = p.walls.find(
      (w) => nodes.get(w.a)!.y_mm === 3_500 && nodes.get(w.b)!.y_mm === 3_500,
    )!;
    const a = nodes.get(south.a)!;
    // Door near the east end, hinged to swing into the room (side picked below).
    const offset = a.x_mm === 0 ? 3_300 : 700;
    p = applyPlanCommands(p, [
      {
        type: 'add_opening',
        opening: {
          wall_id: south.id,
          kind: 'door',
          offset_mm: offset,
          width_mm: 900,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: a.x_mm === 0 ? -1 : 1,
        },
      },
    ]);
  }
  return p;
}

/** A generic piece by key at a centre and rotation (no placement search). */
export function piece(
  key: string,
  id: string,
  x: number,
  y: number,
  rotation_deg = 0,
  levelId = 'l1',
): PlanFurniture {
  return genericPiece(genericFurniture(key)!, id, levelId, { x_mm: x, y_mm: y, rotation_deg });
}
