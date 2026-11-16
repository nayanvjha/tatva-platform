import type { PlanScene, RoomType } from '@tatva/contracts';
import { type TestRoom, vastuPlan } from './plans';

/**
 * BF-194 test homes: a 12 m square plot split into nine 4 m rooms (each above every room minimum
 * the checks use), facing north with the top of the sheet north (bearing 0). Cells row by row from
 * the top: nw n ne / w centre e / sw s se. Sizes are for tests only, not a design recommendation.
 */
export const CELL4: Record<string, { x: number; y: number }> = {
  nw: { x: 0, y: 0 },
  n: { x: 4_000, y: 0 },
  ne: { x: 8_000, y: 0 },
  w: { x: 0, y: 4_000 },
  centre: { x: 4_000, y: 4_000 },
  e: { x: 8_000, y: 4_000 },
  sw: { x: 0, y: 8_000 },
  s: { x: 4_000, y: 8_000 },
  se: { x: 8_000, y: 8_000 },
};

export const room4 = (name: string, type: RoomType, cell: string): TestRoom => ({
  name,
  type,
  ...CELL4[cell]!,
  w: 4_000,
  h: 4_000,
});

/** Pooja in the south-west, master bedroom in the north-east, kitchen in the north: all three
 * default preferences Does not match (BF-195: the kitchen moved from the north-west, which now
 * matches as the usual alternative). */
export const MISPLACED: TestRoom[] = [
  room4('Kitchen', 'kitchen', 'n'),
  room4('Bedroom 3', 'bedroom', 'nw'),
  room4('Master bedroom', 'master_bedroom', 'ne'),
  room4('Bathroom', 'bathroom', 'w'),
  room4('Living', 'living', 'centre'),
  room4('Study', 'study', 'e'),
  room4('Pooja', 'pooja', 'sw'),
  room4('Dining', 'dining', 's'),
  room4('Bedroom 2', 'bedroom', 'se'),
];

export function vastuHome(
  rooms: TestRoom[] = MISPLACED,
  opts: Parameters<typeof vastuPlan>[1] = {},
): PlanScene {
  return vastuPlan(rooms, { plot: { w: 12_000, d: 12_000 }, ...opts });
}

export const FOLLOW_NORTH = { vastu_mode: 'follow' as const, facing: 'north' as const };
