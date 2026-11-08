import type { PlanFinding, PlanScene, PlanStatusStep } from '@tatva/contracts';
import type { PlanAnalysis } from '@tatva/design';
import { area, len, ROOM_TYPE_LABEL } from '../format';
import { roomSize } from './names';

/**
 * The plan as text (DS-030, D-DS-093): every room with its type, inside size, area in both units,
 * its doors and windows and the rooms it opens into; totals; the status step and the checks. Worked
 * out from `analysePlan` and `validatePlan` only, so it always matches the drawing.
 */

export interface OutlineOpening {
  id: string;
  kind: 'door' | 'window' | 'opening';
  /** "Door, 900 mm, to Living" */
  text: string;
}

export interface OutlineRoom {
  id: string;
  name: string;
  type: string;
  /** "3,600 mm by 2,700 mm (11 ft 10 in by 8 ft 10 in)", "overall ..." or "not closed". */
  size: string;
  /** "9.7 m² (105 sq ft)" */
  area: string;
  openings: OutlineOpening[];
  /** Rooms reached through a door or an opening, by name, in plan order. */
  opensInto: { id: string; name: string }[];
}

export interface OutlineFinding {
  severity: PlanFinding['severity'];
  text: string;
  element_ids: string[];
}

export interface PlanOutlineData {
  rooms: OutlineRoom[];
  totals: { rooms: number; walls: number; doors: number; windows: number };
  status: PlanStatusStep;
  errors: number;
  warnings: number;
  findings: OutlineFinding[];
}

export function planOutline(
  plan: PlanScene,
  an: PlanAnalysis,
  findings: readonly PlanFinding[],
  status: PlanStatusStep,
): PlanOutlineData {
  const nameOf = (id: string | null) =>
    id ? (plan.rooms.find((r) => r.id === id)?.name ?? 'a room') : 'outside';
  const rooms = an.rooms.map((g): OutlineRoom => {
    const s = roomSize(an, g.room.id);
    const size = s
      ? `${s.overall ? 'overall ' : ''}${len(s.width_mm, 'metric')} by ${len(s.depth_mm, 'metric')} (${len(s.width_mm, 'imperial')} by ${len(s.depth_mm, 'imperial')})`
      : 'not closed';
    const openings: OutlineOpening[] = [];
    const opensInto: { id: string; name: string }[] = [];
    for (const o of an.openings) {
      const [a, b] = o.sides;
      if (a !== g.room.id && b !== g.room.id) continue;
      const other = a === g.room.id ? b : a;
      const kind =
        o.opening.kind === 'door' || o.opening.kind === 'window' ? o.opening.kind : 'opening';
      const word = kind === 'door' ? 'Door' : kind === 'window' ? 'Window' : 'Opening';
      openings.push({
        id: o.opening.id,
        kind,
        text: `${word}, ${len(o.opening.width_mm, 'metric')}, to ${nameOf(other)}`,
      });
      if (
        kind !== 'window' &&
        other &&
        other !== g.room.id &&
        !opensInto.some((x) => x.id === other)
      )
        opensInto.push({ id: other, name: nameOf(other) });
    }
    return {
      id: g.room.id,
      name: g.room.name,
      type: ROOM_TYPE_LABEL[g.room.type],
      size,
      area: g.polygon
        ? `${area(g.net_area_mm2, 'metric')} (${area(g.net_area_mm2, 'imperial')})`
        : 'not closed',
      openings,
      opensInto,
    };
  });
  const order = { error: 0, warning: 1, info: 2 } as const;
  return {
    rooms,
    totals: {
      rooms: an.rooms.filter((r) => r.polygon).length,
      walls: plan.walls.length,
      doors: plan.openings.filter((o) => o.kind === 'door').length,
      windows: plan.openings.filter((o) => o.kind === 'window').length,
    },
    status,
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    findings: [...findings]
      .sort((a, b) => order[a.severity] - order[b.severity])
      .map((f) => ({
        severity: f.severity,
        text: `${f.severity === 'error' ? 'Error' : f.severity === 'warning' ? 'Warning' : 'Note'}: ${f.message}`,
        element_ids: f.element_ids,
      })),
  };
}
