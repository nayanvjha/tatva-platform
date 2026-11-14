import type { Facing, PlanScene, RoomType } from '@tatva/contracts';
import { applyPlanCommand } from '../commands';
import { createBlankPlan } from '../model';

/**
 * BF-070 test plans (test data only, excluded from the build). The house sits at an odd offset so
 * no coordinate is a round number a summary might print by chance.
 */

export const OX = 1_237;
export const OY = 4_561;

export interface RectRoom {
  name: string;
  type: RoomType;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Living, Pooja (top right: north-east when the top faces north), kitchen, dining, store,
 * three bedrooms (one master), a passage and two bathrooms. 9 m by 10.5 m. */
export const HOUSE: readonly RectRoom[] = [
  { name: 'Living', type: 'living', x: 0, y: 0, w: 5_000, h: 4_500 },
  { name: 'Pooja', type: 'pooja', x: 5_000, y: 0, w: 1_500, h: 1_500 },
  { name: 'Kitchen', type: 'kitchen', x: 6_500, y: 0, w: 2_500, h: 3_000 },
  { name: 'Dining', type: 'dining', x: 5_000, y: 1_500, w: 1_500, h: 3_000 },
  { name: 'Store', type: 'other', x: 6_500, y: 3_000, w: 2_500, h: 1_500 },
  { name: 'Bedroom 1', type: 'master_bedroom', x: 0, y: 4_500, w: 4_000, h: 3_500 },
  { name: 'Passage', type: 'other', x: 4_000, y: 4_500, w: 1_500, h: 3_500 },
  { name: 'Bedroom 2', type: 'bedroom', x: 5_500, y: 4_500, w: 3_500, h: 3_500 },
  { name: 'Bedroom 3', type: 'bedroom', x: 0, y: 8_000, w: 4_000, h: 2_500 },
  { name: 'Bathroom 1', type: 'bathroom', x: 4_000, y: 8_000, w: 2_500, h: 2_500 },
  { name: 'Bathroom 2', type: 'bathroom', x: 6_500, y: 8_000, w: 2_500, h: 2_500 },
];

export function buildHouse(
  rooms: readonly RectRoom[] = HOUSE,
  facing: Facing | null = 'north',
  name = 'Lock test',
): PlanScene {
  let plan = createBlankPlan(name);
  for (const r of rooms)
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: OX + r.x,
      y_mm: OY + r.y,
      w_mm: r.w,
      h_mm: r.h,
      name: r.name,
      room_type: r.type,
    });
  return facing ? applyPlanCommand(plan, { type: 'set_facing', facing }) : plan;
}

export const roomId = (plan: PlanScene, name: string): string => {
  const r = plan.rooms.find((x) => x.name === name);
  if (!r) throw new Error(`no room ${name}`);
  return r.id;
};
