import type { PlanFinding, PlanOpening, PlanScene } from '@tatva/contracts';
import type { PlanAnalysis, RoomGeom } from './analyse';
import { WET_FIGURES, WET_RULE_BASES, sourceLine } from './india';
import { floorOutline, PLUMBER_POINTER, polygonGap } from './wet';

/**
 * Outside air for bathrooms and kitchens (DS-052 sub-task 7). PL-VENT-01: a bathroom with no
 * window or ventilator on an outside wall and no shaft beside it (Haryana Building Code 2017
 * 7.4(4)(i)(a) and (ii)). BF-045: it also checks size, the outside openings of a bathroom must add up
 * to 0.3 m2 with one at least 0.3 m wide (HBC 2017 7.4(1), combined bath and WC; D-BF-0450).
 * PL-VENT-02: a kitchen with no window on an outside wall (7.4(3)(iv) with
 * 7.4(2)(iii)). Both are flags for professional review. PS-1's PL-WIN-01 (window area, one eighth
 * of the floor) is a separate check and is not repeated here.
 */

/** The windows (and ventilators) of a room on wall pieces with the outside beyond them. */
export function outsideWindows(analysis: PlanAnalysis, roomId: string): PlanOpening[] {
  return analysis.openings
    .filter((o) => {
      if (o.opening.kind !== 'window' || !o.wall || !o.sides.includes(roomId)) return false;
      const edge = analysis.edges.find(
        (e) =>
          e.wall_id === o.opening.wall_id &&
          e.t0 <= o.opening.offset_mm &&
          o.opening.offset_mm <= e.t1,
      );
      return edge ? edge.faces.includes(-1) : false;
    })
    .map((o) => o.opening);
}

/** True when the room has a window (or ventilator) on a wall piece with the outside beyond it. */
export function hasOutsideWindow(analysis: PlanAnalysis, roomId: string): boolean {
  return outsideWindows(analysis, roomId).length > 0;
}

/** Area of one opening in mm2; a missing, zero or invalid size counts as nothing (BF-045). */
function openingArea(o: PlanOpening): number {
  const w = Number.isFinite(o.width_mm) && o.width_mm > 0 ? o.width_mm : 0;
  const h = Number.isFinite(o.height_mm) && o.height_mm > 0 ? o.height_mm : 0;
  return w * h;
}

/** Metres to two places with trailing zeros dropped: 270,000 mm2 reads 0.27, 300,000 reads 0.3. */
const two = (v: number): string => String(Number(v.toFixed(2)));

/** True when a `shaft` floor void on this level lies inside or within reach of the room. */
export function hasShaft(plan: PlanScene, g: RoomGeom): boolean {
  const room = floorOutline(g);
  if (room.length < 3) return false;
  return plan.voids.some(
    (v) =>
      v.kind === 'shaft' &&
      polygonGap(
        room,
        v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm })),
      ) <= WET_FIGURES.shaft_reach_mm.value,
  );
}

/** PL-VENT-01 and PL-VENT-02 on one level (`plan` is that level's view). */
export function ventilationFindings(plan: PlanScene, analysis: PlanAnalysis): PlanFinding[] {
  const out: PlanFinding[] = [];
  for (const g of analysis.rooms) {
    if (g.face === null) continue;
    if (g.room.type === 'bathroom') {
      if (hasShaft(plan, g)) continue;
      const windows = outsideWindows(analysis, g.room.id).filter((o) => openingArea(o) > 0);
      if (windows.length === 0) {
        out.push({
          rule_id: 'PL-VENT-01',
          severity: 'warning',
          basis: 'regulation',
          message: `${g.room.name} has no window or ventilator on an outside wall and no shaft beside it. The Haryana code asks for outside air, or a fan to the outside or a shaft open to the sky. Flag for professional review. ${PLUMBER_POINTER}`,
          element_ids: [g.room.id],
          source: sourceLine(WET_RULE_BASES.bath_outside_air),
        });
        continue;
      }
      const minArea = WET_FIGURES.bath_opening_min_mm2.value;
      const minWidth = WET_FIGURES.bath_opening_min_width_mm.value;
      const area = windows.reduce((sum, o) => sum + openingArea(o), 0);
      const widest = Math.max(...windows.map((o) => o.width_mm));
      if (area >= minArea && widest >= minWidth) continue;
      const widthNote =
        widest < minWidth ? ` The widest is about ${two(widest / 1_000)} m wide.` : '';
      out.push({
        rule_id: 'PL-VENT-01',
        severity: 'warning',
        basis: 'regulation',
        message: `${g.room.name}: the outside openings add up to about ${two(area / 1_000_000)} m²; the Haryana code figure for a combined bath and WC is ${two(minArea / 1_000_000)} m², at least ${two(minWidth / 1_000)} m wide.${widthNote} The plan cannot tell a separate WC from a bathroom, so Tatva uses the combined figure. Flag for professional review. ${PLUMBER_POINTER}`,
        element_ids: [g.room.id],
        source: sourceLine(WET_FIGURES.bath_opening_min_mm2.basis),
      });
    } else if (g.room.type === 'kitchen') {
      if (hasOutsideWindow(analysis, g.room.id)) continue;
      out.push({
        rule_id: 'PL-VENT-02',
        severity: 'warning',
        basis: 'regulation',
        message: `${g.room.name} has no window on an outside wall. The Haryana code treats a kitchen as a habitable room, with windows to open air. Flag for professional review. ${PLUMBER_POINTER}`,
        element_ids: [g.room.id],
        source: sourceLine(WET_RULE_BASES.kitchen_outside_air),
      });
    }
  }
  return out;
}
