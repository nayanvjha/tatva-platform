import type { Facing, PlanScene, RoomType } from '@tatva/contracts';
import type { Point } from '../../geometry';
import {
  activeVastuPreferences,
  VASTU_PREFERENCES,
  type VastuPreference,
  VASTU_SOURCE,
} from '../india';
import { compassZone } from '../validate';

/**
 * The Vastu preference score (DS-019 sub-task 9, D-DS-158). Only when the person turned Vastu on
 * and the facing is known; only the three existing `VASTU_PREFERENCES` (no new rule: new Vastu
 * content waits on SD-13, DS-051); zones from `compassZone`, read the same way as the PL-VASTU
 * check (room anchor within the box of the plan's corners). It is never part of the main score
 * and never rejects a layout; the search uses it only to break a tie between equal main scores.
 */

export interface VastuItem {
  id: string;
  text: string;
  met: boolean;
  room: string | null;
}

export interface VastuScore {
  met: number;
  of: number;
  items: VastuItem[];
  note: string;
}

export const VASTU_NOTE = 'A preference, not a building rule.';

export interface VastuRoomPoint {
  name: string;
  type: RoomType;
  at: Point;
}

/** The score from room points and the plan's box; null when Vastu is off or facing unknown. */
export function vastuFromPoints(
  vastu: boolean,
  facing: Facing | null,
  box: { x0: number; y0: number; x1: number; y1: number },
  rooms: readonly VastuRoomPoint[],
  /** DS-051: the preferences switched on (default: the whole default set). */
  prefs: readonly VastuPreference[] = VASTU_PREFERENCES,
): VastuScore | null {
  if (!vastu || !facing || !prefs.length) return null;
  const items: VastuItem[] = [];
  for (const pref of prefs) {
    const list = rooms.filter((r) => pref.types.includes(r.type));
    if (!list.length) continue;
    const r = list[0]!;
    const zone = compassZone(
      facing,
      (r.at.x - box.x0) / Math.max(1, box.x1 - box.x0),
      (r.at.y - box.y0) / Math.max(1, box.y1 - box.y0),
    );
    items.push({ id: pref.id, text: pref.text, met: zone === pref.zone, room: r.name });
  }
  return {
    met: items.filter((i) => i.met).length,
    of: items.length,
    items,
    note: `${VASTU_NOTE} ${VASTU_SOURCE}`,
  };
}

/** The score of a finished plan, from its own facing, brief and room anchors. */
export function vastuScore(plan: PlanScene): VastuScore | null {
  const prefs = activeVastuPreferences(plan.brief);
  if (!prefs.length || !plan.facing || !plan.nodes.length) return null;
  const xs = plan.nodes.map((n) => n.x_mm);
  const ys = plan.nodes.map((n) => n.y_mm);
  return vastuFromPoints(
    true,
    plan.facing,
    { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
    plan.rooms.map((r) => ({
      name: r.name,
      type: r.type,
      at: { x: r.anchor.x_mm, y: r.anchor.y_mm },
    })),
    prefs,
  );
}
