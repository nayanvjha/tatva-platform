import type { PlanOpening, PlanScene, RoomType } from '@tatva/contracts';
import { applyPlanCommand } from '../commands';
import { createBlankPlan } from '../model';

/** DS-052 test helpers: rectangular rooms and openings placed by position (mm). */

export function rect(
  plan: PlanScene,
  x: number,
  y: number,
  w: number,
  h: number,
  name: string,
  type: RoomType,
  levelId?: string,
): PlanScene {
  return applyPlanCommand(plan, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: y,
    w_mm: w,
    h_mm: h,
    name,
    room_type: type,
    ...(levelId ? { level_id: levelId } : {}),
  });
}

/** The wall that carries the point (x, y) on its centre line, with the offset of the point. */
export function wallAt(plan: PlanScene, x: number, y: number): { id: string; offset: number } {
  const node = new Map(plan.nodes.map((n) => [n.id, n]));
  for (const w of plan.walls) {
    const a = node.get(w.a)!;
    const b = node.get(w.b)!;
    const len = Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
    const t = ((x - a.x_mm) * (b.x_mm - a.x_mm) + (y - a.y_mm) * (b.y_mm - a.y_mm)) / len;
    const off = Math.abs((x - a.x_mm) * (b.y_mm - a.y_mm) - (y - a.y_mm) * (b.x_mm - a.x_mm)) / len;
    if (off < 1 && t > 0 && t < len) return { id: w.id, offset: t };
  }
  throw new Error(`No wall at ${x}, ${y}`);
}

export function opening(
  plan: PlanScene,
  x: number,
  y: number,
  kind: PlanOpening['kind'],
  width = 900,
  sill = kind === 'window' ? 900 : 0,
  height = kind === 'window' ? 1_200 : 2_100,
): PlanScene {
  const w = wallAt(plan, x, y);
  return applyPlanCommand(plan, {
    type: 'add_opening',
    opening: {
      wall_id: w.id,
      kind,
      offset_mm: w.offset,
      width_mm: width,
      height_mm: height,
      sill_mm: sill,
      swing: kind === 'door' ? 'left' : 'none',
      side: 1,
    },
  });
}

export const blank = () => createBlankPlan('Wet test');
