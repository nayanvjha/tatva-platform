import type { Facing, PlanBrief, PlanNorth, PlanScene, RoomType } from '@tatva/contracts';
import { applyPlanCommand } from '../../commands';
import { DEFAULT_BRIEF } from '../../language';
import { createBlankPlan } from '../../model';

/** BF-191 test plans: rooms as rectangles on a plot, with a brief, facing and north. */
export interface TestRoom {
  name: string;
  type: RoomType;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function vastuPlan(
  rooms: TestRoom[],
  opts: {
    plot?: { w: number; d: number } | null;
    facing?: Facing | null;
    north?: PlanNorth | null;
    brief?: Partial<PlanBrief> | null;
  } = {},
): PlanScene {
  const plot = opts.plot === undefined ? { w: 9_000, d: 9_000 } : opts.plot;
  let plan = createBlankPlan(
    'Vastu test',
    plot ? { width_mm: plot.w, depth_mm: plot.d, source: 'user' } : null,
  );
  for (const r of rooms)
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: r.x,
      y_mm: r.y,
      w_mm: r.w,
      h_mm: r.h,
      name: r.name,
      room_type: r.type,
    });
  return {
    ...plan,
    facing: opts.facing === undefined ? 'north' : opts.facing,
    north: opts.north ?? null,
    brief:
      opts.brief === null
        ? null
        : { ...DEFAULT_BRIEF, vastu: true, extras: ['pooja'], ...(opts.brief ?? {}) },
  };
}

/**
 * A 9 m square plot split into nine 3 m cells. With the top of the sheet facing north (bearing 0)
 * the cells are, row by row from the top: nw n ne / w centre e / sw s se.
 */
export const CELL_AT: Record<string, { x: number; y: number }> = {
  nw: { x: 0, y: 0 },
  n: { x: 3_000, y: 0 },
  ne: { x: 6_000, y: 0 },
  w: { x: 0, y: 3_000 },
  centre: { x: 3_000, y: 3_000 },
  e: { x: 6_000, y: 3_000 },
  sw: { x: 0, y: 6_000 },
  s: { x: 3_000, y: 6_000 },
  se: { x: 6_000, y: 6_000 },
};

export const room = (
  name: string,
  type: RoomType,
  cell: string,
  w = 3_000,
  h = 3_000,
): TestRoom => ({ name, type, ...CELL_AT[cell]!, w, h });

/** The three default rooms in their recommended zones (bearing 0). */
export const ALL_MATCH: TestRoom[] = [
  room('Kitchen', 'kitchen', 'se'),
  room('Master bedroom', 'master_bedroom', 'sw'),
  room('Pooja', 'pooja', 'ne'),
];
