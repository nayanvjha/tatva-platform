import { WALL_TYPES } from '../india';
import { ROOM_MINIMUMS } from '../../rules';
import type { Programme, ProgrammeRoom } from './programme';

/**
 * BF-043 (D-BF-0431): the layout search sizes rooms on wall centre lines, while the room minimum
 * checks (RM-01, RM-02, RM-04, HBC 2017) measure inside the wall faces. With the hard check hook
 * on, the search therefore asks each room with a regulation minimum for its least width plus a
 * wall allowance (`NET_ALLOWANCE_MM`, a tuning value), and drops a candidate early when a room's
 * cells cannot reach the minimum inside the walls (`netMinimumMiss`). Without the hook nothing
 * here runs, so output is unchanged.
 */

/** Least width a room loses to its walls: half an internal wall on each side. */
export const NET_WALL_LOSS_MM = WALL_TYPES.interior.default_mm;
/** Width added to a regulated room's minimum in the search (a tuning value, D-BF-0431). */
export const NET_ALLOWANCE_MM = 230;

export interface NetMinimum {
  area_mm2: number;
  width_mm: number;
}

/** The regulation minimum (inside the walls) of each room that has one, by room id. */
export function netMinimums(p: Programme): Map<string, NetMinimum> {
  const out = new Map<string, NetMinimum>();
  for (const r of p.rooms) {
    const rule = ROOM_MINIMUMS[r.type];
    if (rule) out.set(r.id, { area_mm2: rule.min_area_mm2, width_mm: rule.min_width_mm });
  }
  return out;
}

/** The programme with every regulated room's least width raised by `allowance` (areas unchanged,
 * so the area screening and refusals stay the same). */
export function netAwareProgramme(p: Programme, allowance = NET_ALLOWANCE_MM): Programme {
  const reg = netMinimums(p);
  const lift = (r: ProgrammeRoom): ProgrammeRoom =>
    reg.has(r.id) ? { ...r, min_width_mm: r.min_width_mm + allowance } : r;
  const rooms = p.rooms.map(lift);
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const bathOf = new Map<string, ProgrammeRoom>();
  for (const [k, v] of p.bathOf) bathOf.set(k, byId.get(v.id) ?? v);
  return { rooms, target_mm2: p.target_mm2, bathOf };
}

/** True when a room's cells cannot meet its minimum inside the walls: the bounding box's short
 * side less the least wall loss is under the width, or the centre-line area is under the area. */
export function netMinimumMiss(min: NetMinimum, area: number, w: number, h: number): boolean {
  return Math.min(w, h) - NET_WALL_LOSS_MM < min.width_mm - 1 || area < min.area_mm2;
}
