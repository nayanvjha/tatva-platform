import type { PlanScene } from '@tatva/contracts';
import { compareIds } from './robust';

/**
 * DS-055 (run by BF-141): site visit matching. Pure and deterministic. A named professional
 * measures walls on site; only walls measured within the tolerance become `site_verified`, and
 * geometry is never moved. The tolerance is a setting (PROPOSED, an estimate; SD-10 left it open),
 * passed in by the caller.
 */

export interface SiteMeasurementInput {
  element_id: string;
  measured_mm: number;
  photos: number;
}

export interface SiteWallDifference {
  wall_id: string;
  level_id: string;
  drawn_mm: number;
  measured_mm: number;
  /** measured minus drawn, in mm (negative when the wall is shorter on site). */
  difference_mm: number;
  within_tolerance: boolean;
  photos: number;
}

export interface SiteVisitStamp {
  visitor_name: string;
  /** ISO date of the visit (the caller's clock). */
  date: string;
}

/** The drawn centre-line length of each wall, rounded to the millimetre. */
export function drawnWallLengths(plan: PlanScene): Map<string, number> {
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  const out = new Map<string, number>();
  for (const w of plan.walls) {
    const a = nodes.get(w.a);
    const b = nodes.get(w.b);
    if (!a || !b) continue;
    out.set(w.id, Math.round(Math.hypot(a.x_mm - b.x_mm, a.y_mm - b.y_mm)));
  }
  return out;
}

/**
 * Per measured wall: drawn, measured, difference, within tolerance, photos. Sorted by the largest
 * difference first, then by wall id. Measurements of an id that is not a wall are left out.
 */
export function compareSiteMeasurements(
  plan: PlanScene,
  measurements: readonly SiteMeasurementInput[],
  toleranceMm: number,
): SiteWallDifference[] {
  const drawn = drawnWallLengths(plan);
  const levelOf = new Map(plan.nodes.map((n) => [n.id, n.level_id]));
  const wallLevel = new Map(plan.walls.map((w) => [w.id, levelOf.get(w.a) ?? '']));
  const out: SiteWallDifference[] = [];
  for (const m of measurements) {
    const d = drawn.get(m.element_id);
    if (d === undefined) continue;
    const diff = Math.round(m.measured_mm - d);
    out.push({
      wall_id: m.element_id,
      level_id: wallLevel.get(m.element_id) ?? '',
      drawn_mm: d,
      measured_mm: Math.round(m.measured_mm),
      difference_mm: diff,
      within_tolerance: Math.abs(diff) <= toleranceMm,
      photos: m.photos,
    });
  }
  return out.sort(
    (a, b) =>
      Math.abs(b.difference_mm) - Math.abs(a.difference_mm) || compareIds(a.wall_id, b.wall_id),
  );
}

/**
 * A new plan where only walls measured within tolerance are `site_verified`, with an uncertainty of
 * at least the measured difference and a note naming the visit. Nothing else changes: no node
 * moves, and walls outside tolerance or not measured keep their source.
 */
export function applySiteVerification(
  plan: PlanScene,
  measurements: readonly SiteMeasurementInput[],
  toleranceMm: number,
  visit: SiteVisitStamp,
): { plan: PlanScene; verified: string[]; outside: string[] } {
  const diffs = compareSiteMeasurements(plan, measurements, toleranceMm);
  const ok = new Map(diffs.filter((d) => d.within_tolerance).map((d) => [d.wall_id, d]));
  const note = `Site visit by ${visit.visitor_name}, ${visit.date}`.slice(0, 200);
  return {
    plan: {
      ...plan,
      walls: plan.walls.map((w) => {
        const d = ok.get(w.id);
        if (!d) return w;
        return {
          ...w,
          length: {
            ...w.length,
            source: 'site_verified',
            confidence: null,
            uncertainty_mm: Math.min(
              5_000,
              Math.max(w.length.uncertainty_mm, Math.abs(d.difference_mm)),
            ),
            note,
          },
        };
      }),
    },
    verified: [...ok.keys()].sort(compareIds),
    outside: diffs
      .filter((d) => !d.within_tolerance)
      .map((d) => d.wall_id)
      .sort(compareIds),
  };
}

/** FNV-1a over the UTF-16 code units, as 8 hex digits, run twice with different seeds. */
function fnv(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * DS-055 item 8: a hash of the plan's geometry (nodes, walls with ends, thickness and kind,
 * openings, rooms and levels), ignoring provenance, notes, furniture, reviews and the name. Two
 * versions with the same fingerprint differ only in how their lengths are known. A professional
 * review of version N counts for the site-verified version written from it only when the
 * fingerprints match; execution approval never carries forward.
 */
export function geometryFingerprint(plan: PlanScene): string {
  const byId = <T extends { id: string }>(list: readonly T[]) =>
    [...list].sort((a, b) => compareIds(a.id, b.id));
  const canon = {
    levels: byId(plan.levels).map((l) => [l.id, l.order, l.elevation.value_mm]),
    nodes: byId(plan.nodes).map((n) => [n.id, n.level_id, n.x_mm, n.y_mm]),
    walls: byId(plan.walls).map((w) => [w.id, w.a, w.b, w.thickness_mm, w.kind]),
    openings: byId(plan.openings).map((o) => [
      o.id,
      o.wall_id,
      o.kind,
      o.offset_mm,
      o.width_mm,
      o.height_mm,
      o.sill_mm,
      o.swing,
    ]),
    rooms: byId(plan.rooms).map((r) => [r.id, r.level_id, r.type, r.anchor.x_mm, r.anchor.y_mm]),
    wall_height: plan.wall_height.value_mm,
  };
  const text = JSON.stringify(canon);
  return `g1-${fnv(text, 0x811c9dc5)}${fnv(text, 0x01234567)}`;
}
