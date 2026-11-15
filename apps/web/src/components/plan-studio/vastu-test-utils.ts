import type { Facing, PlanBrief, PlanNorth, PlanScene, RoomType } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, DEFAULT_BRIEF } from '@tatva/design';

/**
 * BF-193 test plans: a 9 m square plot cut into nine 3 m cells. With the top facing north
 * (bearing 0) the cells are, row by row: nw n ne / w centre e / sw s se.
 */
const CELL: Record<string, [number, number]> = {
  nw: [0, 0],
  n: [3_000, 0],
  ne: [6_000, 0],
  w: [0, 3_000],
  centre: [3_000, 3_000],
  e: [6_000, 3_000],
  sw: [0, 6_000],
  s: [3_000, 6_000],
  se: [6_000, 6_000],
};

export function vastuTestPlan(
  rooms: [string, RoomType, string][] = [
    ['Kitchen', 'kitchen', 'se'],
    ['Master bedroom', 'master_bedroom', 'sw'],
    ['Pooja', 'pooja', 'ne'],
  ],
  opts: {
    facing?: Facing | null;
    north?: PlanNorth | null;
    brief?: Partial<PlanBrief> | null;
  } = {},
): PlanScene {
  let p = createBlankPlan('Vastu home', { width_mm: 9_000, depth_mm: 9_000, source: 'user' });
  for (const [name, room_type, cell] of rooms) {
    const [x, y] = CELL[cell]!;
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: x,
      y_mm: y,
      w_mm: 3_000,
      h_mm: 3_000,
      name,
      room_type,
    });
  }
  return {
    ...p,
    facing: opts.facing === undefined ? 'north' : opts.facing,
    north: opts.north ?? null,
    brief:
      opts.brief === null
        ? null
        : { ...DEFAULT_BRIEF, vastu: true, extras: ['pooja'], ...(opts.brief ?? {}) },
  };
}
