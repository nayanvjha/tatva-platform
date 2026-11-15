import type { PlanScene } from '@tatva/contracts';
import { analysePlan, projectOnWall } from '../analyse';
import { applyPlanCommand, applyPlanCommands } from '../commands';
import { placeDoorBetween } from '../language';
import { createBlankPlan } from '../model';
import { HOUSE, OX, OY, type RectRoom, roomId } from './lock-plans';

/**
 * BF-071 test plans (test data only, excluded from the build). BF-070's house (`HOUSE`) drawn the
 * way the generator draws: inner walls are Tatva's estimate (`ai_estimate`), the outside walls
 * rest on the person's plot (`user`), with a front door into the living room and a door into
 * every room, so the plan starts with every room reachable.
 */

const DOORS: [string, string][] = [
  ['Living', 'Dining'],
  ['Dining', 'Pooja'],
  ['Dining', 'Kitchen'],
  ['Kitchen', 'Store'],
  ['Living', 'Passage'],
  ['Passage', 'Bedroom 1'],
  ['Passage', 'Bedroom 2'],
  ['Passage', 'Bathroom 1'],
  ['Bedroom 1', 'Bedroom 3'],
  ['Bedroom 2', 'Bathroom 2'],
];

export function buildRoomHouse(
  rooms: readonly RectRoom[] = HOUSE,
  doors: readonly [string, string][] = DOORS,
): PlanScene {
  let plan = createBlankPlan('Room tools test');
  for (const r of rooms)
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: OX + r.x,
      y_mm: OY + r.y,
      w_mm: r.w,
      h_mm: r.h,
      name: r.name,
      room_type: r.type,
      source: 'ai_estimate',
    });
  plan = applyPlanCommand(plan, { type: 'set_facing', facing: 'north' });
  const an = analysePlan(plan);
  const outer = an.edges.filter((e) => e.faces.includes(-1)).map((e) => e.wall_id);
  plan = applyPlanCommand(plan, {
    type: 'set_wall_source',
    ids: [...new Set(outer)],
    source: 'user',
  });
  for (const [a, b] of doors) {
    const ra = plan.rooms.find((r) => r.id === roomId(plan, a))!;
    const rb = plan.rooms.find((r) => r.id === roomId(plan, b))!;
    const placed = placeDoorBetween(plan, analysePlan(plan), ra, rb, 'door');
    if (!placed.ok) throw new Error(`${a}-${b}: ${placed.reason}`);
    plan = applyPlanCommand(plan, placed.command);
  }
  // The front door: on the living room's north wall.
  const a1 = analysePlan(plan);
  const front = [...a1.walls.values()].find((w) => {
    const p = projectOnWall(w, { x: OX + 2_500, y: OY });
    return Math.abs(p.off) < 2 && p.t > 0 && p.t < w.length_mm;
  })!;
  plan = applyPlanCommands(plan, [
    {
      type: 'add_opening',
      opening: {
        wall_id: front.wall.id,
        kind: 'door',
        offset_mm: Math.round(projectOnWall(front, { x: OX + 2_500, y: OY }).t),
        width_mm: 1_000,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    },
  ]);
  return plan;
}

/** A small home with two bedrooms of the same size side by side (for a swap). */
export const TWIN_HOUSE: readonly RectRoom[] = [
  { name: 'Living', type: 'living', x: 0, y: 0, w: 6_000, h: 4_000 },
  { name: 'Bedroom 1', type: 'bedroom', x: 0, y: 4_000, w: 3_000, h: 3_500 },
  { name: 'Bedroom 2', type: 'bedroom', x: 3_000, y: 4_000, w: 3_000, h: 3_500 },
];
export const TWIN_DOORS: readonly [string, string][] = [
  ['Living', 'Bedroom 1'],
  ['Living', 'Bedroom 2'],
];

/** BF-070's house with the dining room away from the kitchen (Bedroom 3's place). */
export const APART_HOUSE: readonly RectRoom[] = HOUSE.map((r) =>
  r.name === 'Dining'
    ? { ...r, name: 'Hall', type: 'other' as const }
    : r.name === 'Bedroom 3'
      ? { ...r, name: 'Dining', type: 'dining' as const }
      : r,
);
export const APART_DOORS: readonly [string, string][] = DOORS.map(([a, b]) => [
  a === 'Dining' ? 'Hall' : a === 'Bedroom 3' ? 'Dining' : a,
  b === 'Dining' ? 'Hall' : b === 'Bedroom 3' ? 'Dining' : b,
]);
