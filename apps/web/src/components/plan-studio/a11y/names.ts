import type { PlanScene } from '@tatva/contracts';
import { type PlanAnalysis, type RoomGeom, roomSizeLines } from '@tatva/design';
import { len, ROOM_TYPE_LABEL, SOURCE_LABEL, type Units } from '../format';

/**
 * Accessible names for what is drawn on the plan canvas (DS-030). They are plain strings built
 * from plan data and only ever placed in text nodes and attribute values by React, so markup in a
 * room name shows as the characters typed (no HTML is parsed).
 */

/** The inside width and depth of a room, or null when it is not closed. */
export function roomSize(
  an: PlanAnalysis,
  roomId: string,
): { width_mm: number; depth_mm: number; overall: boolean } | null {
  const lines = roomSizeLines(an, roomId);
  const w = lines.find((l) => l.axis === 'width');
  const d = lines.find((l) => l.axis === 'depth');
  if (!w || !d) return null;
  return { width_mm: w.value_mm, depth_mm: d.value_mm, overall: w.overall };
}

/** "3.0 by 2.7 metres" or "9 ft 10 in by 8 ft 10 in"; "overall" first for a room that is not a
 * rectangle. */
export function sizePhrase(
  size: { width_mm: number; depth_mm: number; overall: boolean },
  units: Units,
): string {
  const body =
    units === 'metric'
      ? `${(size.width_mm / 1_000).toFixed(1)} by ${(size.depth_mm / 1_000).toFixed(1)} metres`
      : `${len(size.width_mm, units)} by ${len(size.depth_mm, units)}`;
  return `${size.overall ? 'overall ' : ''}${body}`;
}

/** "8.1 square metres" or "87 square feet". */
export function areaPhrase(mm2: number, units: Units): string {
  if (units === 'metric') return `${(mm2 / 1_000_000).toFixed(1)} square metres`;
  return `${Math.round(mm2 / 92_903.04)} square feet`;
}

/** "Kitchen, 3.0 by 2.7 metres, 8.1 square metres". */
export function roomLabel(an: PlanAnalysis, r: RoomGeom, units: Units): string {
  const size = roomSize(an, r.room.id);
  const parts = [r.room.name || ROOM_TYPE_LABEL[r.room.type]];
  if (size) parts.push(sizePhrase(size, units));
  if (r.polygon) parts.push(areaPhrase(r.net_area_mm2, units));
  else parts.push('not closed');
  return parts.join(', ');
}

/** The rooms either side of a wall or opening, by name ("between Kitchen and Dining"). */
function sidesPhrase(plan: PlanScene, sides: readonly (string | null)[]): string {
  const names = sides.map((id) =>
    id ? (plan.rooms.find((r) => r.id === id)?.name ?? 'a room') : 'outside',
  );
  const [a, b] = names;
  if (!a && !b) return '';
  if (a === b) return `, in ${a}`;
  return `, between ${a ?? 'outside'} and ${b ?? 'outside'}`;
}

/** The rooms each wall bounds, from the faces either side of its pieces: one pass per plan. */
export function wallSidesMap(an: PlanAnalysis): Map<string, (string | null)[]> {
  const sets = new Map<string, Set<string | null>>();
  for (const e of an.edges) {
    let set = sets.get(e.wall_id);
    if (!set) sets.set(e.wall_id, (set = new Set()));
    for (const f of e.faces) set.add(f < 0 ? null : (an.roomOfFace.get(f) ?? null));
  }
  const out = new Map<string, (string | null)[]>();
  for (const [id, set] of sets) out.set(id, [...set].slice(0, 2));
  return out;
}

/** The rooms a wall bounds. */
export function wallSides(an: PlanAnalysis, wallId: string): (string | null)[] {
  return wallSidesMap(an).get(wallId) ?? [];
}

/** How a wall's estimated length is spoken in its accessible name. */
export const ESTIMATE_SPOKEN = "Tatva's guess, please check";

/** "Wall, 3,600 mm, outside wall, entered by you, between Kitchen and outside". */
export function wallLabel(
  plan: PlanScene,
  an: PlanAnalysis,
  wallId: string,
  units: Units,
  sides?: Map<string, (string | null)[]>,
): string {
  const w = plan.walls.find((x) => x.id === wallId);
  const g = an.walls.get(wallId);
  if (!w || !g) return 'Wall';
  // DS-014: partition and glass walls say so; outside and inside keep their PS-1 words.
  const kind =
    w.kind === 'exterior'
      ? 'outside wall'
      : w.kind === 'interior'
        ? 'inside wall'
        : w.kind === 'partition'
          ? 'partition'
          : 'glass wall';
  // BF-170 (D-BF-1703): a length the layout rules or the plan reader estimated is spoken as
  // "Tatva's guess, please check" (the BF-160 pack's words), never "ai estimate": the rule path
  // never says "AI" outside an honesty label.
  const source =
    w.length.source === 'ai_estimate'
      ? ESTIMATE_SPOKEN
      : SOURCE_LABEL[w.length.source].toLowerCase();
  return `Wall, ${len(g.length_mm, units)}, ${kind}, ${source}${sidesPhrase(plan, sides ? (sides.get(wallId) ?? []) : wallSides(an, wallId))}`;
}

/** "Door, 900 mm, between Kitchen and Living". */
export function openingLabel(
  plan: PlanScene,
  an: PlanAnalysis,
  openingId: string,
  units: Units,
): string {
  const o = an.openings.find((x) => x.opening.id === openingId);
  if (!o) return 'Opening';
  const kind =
    o.opening.kind === 'door' ? 'Door' : o.opening.kind === 'window' ? 'Window' : 'Opening';
  return `${kind}, ${len(o.opening.width_mm, units)}${sidesPhrase(plan, o.sides)}`;
}

/** The DOM id of a canvas element, for `aria-activedescendant` (unique per canvas). */
export function elementDomId(prefix: string, kind: string, id: string): string {
  return `${prefix}-${kind}-${id.replace(/[^A-Za-z0-9_-]/g, '_')}`;
}
