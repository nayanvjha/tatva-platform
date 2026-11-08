import type { PlanScene } from '@tatva/contracts';
import type { PlanAnalysis } from '@tatva/design';
import { len, type Units } from '../format';
import { roomSize, sizePhrase } from './names';

/**
 * One short sentence saying what changed between two plans, for the polite live region (DS-030):
 * "Kitchen is now 3.0 by 2.7 metres", "Moved 300 millimetres", "Door added". Worked out from the
 * plans themselves, so every route that changes the plan (tools, inspector, keys, assistant,
 * undo) is described the same way. Null when nothing a person would notice changed.
 */
export function describeChange(
  prev: PlanScene,
  next: PlanScene,
  prevAn: PlanAnalysis,
  nextAn: PlanAnalysis,
  units: Units,
): string | null {
  if (prev === next) return null;
  const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

  // Rooms added, removed or renamed.
  const prevRooms = new Map(prev.rooms.map((r) => [r.id, r]));
  const nextRooms = new Map(next.rooms.map((r) => [r.id, r]));
  const added = next.rooms.filter((r) => !prevRooms.has(r.id));
  const removed = prev.rooms.filter((r) => !nextRooms.has(r.id));
  if (added.length === 1 && removed.length === 0) return `${added[0]!.name} added`;
  if (removed.length === 1 && added.length === 0) return `${removed[0]!.name} removed`;
  if (added.length || removed.length)
    return `Rooms changed: ${added.length} added, ${removed.length} removed`;
  for (const r of next.rooms) {
    const p = prevRooms.get(r.id);
    if (p && p.name !== r.name) return `${p.name} renamed to ${r.name}`;
    if (p && p.type !== r.type) return `${r.name} type changed`;
  }

  // Doors and windows.
  const dOpen = next.openings.length - prev.openings.length;
  if (dOpen > 0) {
    const kinds = new Set(prev.openings.map((o) => o.id));
    const fresh = next.openings.filter((o) => !kinds.has(o.id));
    const k = fresh.length === 1 ? (fresh[0]!.kind === 'window' ? 'Window' : 'Door') : null;
    return k ? `${k} added` : count(dOpen, 'Opening added', 'openings added');
  }
  if (dOpen < 0) return count(-dOpen, 'Opening removed', 'openings removed');

  // Walls.
  const dWalls = next.walls.length - prev.walls.length;
  if (dWalls > 0) return count(dWalls, 'Wall added', 'walls added');
  if (dWalls < 0) return count(-dWalls, 'Wall removed', 'walls removed');

  // A room whose inside size changed.
  for (const g of nextAn.rooms) {
    const before = roomSize(prevAn, g.room.id);
    const after = roomSize(nextAn, g.room.id);
    if (
      before &&
      after &&
      (Math.round(before.width_mm) !== Math.round(after.width_mm) ||
        Math.round(before.depth_mm) !== Math.round(after.depth_mm))
    )
      return `${g.room.name} is now ${sizePhrase(after, units)}`;
  }

  // Corners that moved (a nudge, a wall drag).
  const prevNodes = new Map(prev.nodes.map((n) => [n.id, n]));
  for (const n of next.nodes) {
    const p = prevNodes.get(n.id);
    if (p && (p.x_mm !== n.x_mm || p.y_mm !== n.y_mm)) {
      const d = Math.round(Math.hypot(n.x_mm - p.x_mm, n.y_mm - p.y_mm));
      return units === 'metric' ? `Moved ${d} millimetres` : `Moved ${len(d, units)}`;
    }
  }

  // Openings resized or slid along their wall.
  const prevOpen = new Map(prev.openings.map((o) => [o.id, o]));
  for (const o of next.openings) {
    const p = prevOpen.get(o.id);
    if (p && p.width_mm !== o.width_mm)
      return `${o.kind === 'window' ? 'Window' : 'Door'} is now ${len(o.width_mm, units)} wide`;
    if (p && p.offset_mm !== o.offset_mm)
      return `${o.kind === 'window' ? 'Window' : 'Door'} moved along its wall`;
  }

  if (next.dimensions.length !== prev.dimensions.length)
    return next.dimensions.length > prev.dimensions.length
      ? 'Dimension added'
      : 'Dimension removed';
  if (next.annotations.length !== prev.annotations.length)
    return next.annotations.length > prev.annotations.length ? 'Note added' : 'Note removed';
  if (next.name !== prev.name) return `Plan renamed to ${next.name}`;
  return 'Plan changed';
}
