import type { PlanScene } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan } from './analyse';
import { furnitureBoxes } from './furniture/boxes';

/**
 * EC-013 (D-EC-1303, spec 12.6 point 1): the 2D plan and the 3D view must show the same objects in
 * the same places. `expectedSolids` lists what the 2D drawing places (floors from the room
 * polygons, furniture from the same footprints the 2D canvas draws), as boxes in plan millimetres.
 * The 3D view measures the meshes it actually built and `compareSolids` reports every object that
 * is missing, extra or not where the plan says. A disagreement is never silent: the 3D view says
 * so and points back to the 2D plan.
 */
export interface SolidBox {
  id: string;
  kind: 'floor' | 'furniture';
  label: string;
  min_x: number;
  max_x: number;
  min_y: number;
  max_y: number;
  /** Bottom and top in millimetres; floors are flat (both 0). */
  z0: number;
  z1: number;
}

export interface ViewMismatch {
  id: string;
  kind: SolidBox['kind'];
  label: string;
  problem: 'missing' | 'extra' | 'moved';
  /** Largest difference found, in millimetres (0 for missing or extra). */
  off_mm: number;
}

/** 2 mm: below what a person can see at any zoom the view allows, above float rounding. */
export const VIEW_AGREEMENT_TOLERANCE_MM = 2;

function bounds(poly: readonly Point[]) {
  let min_x = Infinity;
  let max_x = -Infinity;
  let min_y = Infinity;
  let max_y = -Infinity;
  for (const p of poly) {
    min_x = Math.min(min_x, p.x);
    max_x = Math.max(max_x, p.x);
    min_y = Math.min(min_y, p.y);
    max_y = Math.max(max_y, p.y);
  }
  return { min_x, max_x, min_y, max_y };
}

/** What the 2D plan places on one level (the plan's lowest when `levelId` is absent). */
export function expectedSolids(
  plan: PlanScene,
  options: { furniture: boolean; levelId?: string | null } = { furniture: true },
): SolidBox[] {
  const out: SolidBox[] = [];
  for (const r of analysePlan(plan, options.levelId).rooms) {
    if (!r.polygon) continue;
    out.push({
      id: `floor:${r.room.id}`,
      kind: 'floor',
      label: r.room.name,
      ...bounds(r.polygon),
      z0: 0,
      z1: 0,
    });
  }
  if (options.furniture)
    for (const b of furnitureBoxes(plan, options.levelId))
      out.push({
        id: `furniture:${b.id}`,
        kind: 'furniture',
        label: b.label,
        ...bounds(b.polygon),
        z0: b.z0,
        z1: b.z1,
      });
  return out;
}

/** Every object that differs between the plan's list and the 3D view's measured list. */
export function compareSolids(
  expected: readonly SolidBox[],
  measured: readonly SolidBox[],
  tolerance_mm = VIEW_AGREEMENT_TOLERANCE_MM,
): ViewMismatch[] {
  const seen = new Map(measured.map((m) => [m.id, m]));
  const out: ViewMismatch[] = [];
  for (const e of expected) {
    const m = seen.get(e.id);
    seen.delete(e.id);
    if (!m) {
      out.push({ id: e.id, kind: e.kind, label: e.label, problem: 'missing', off_mm: 0 });
      continue;
    }
    const diffs = [
      e.min_x - m.min_x,
      e.max_x - m.max_x,
      e.min_y - m.min_y,
      e.max_y - m.max_y,
      ...(e.kind === 'floor' ? [] : [e.z0 - m.z0, e.z1 - m.z1]),
    ].map(Math.abs);
    const off = Math.max(...diffs);
    if (!(off <= tolerance_mm))
      out.push({
        id: e.id,
        kind: e.kind,
        label: e.label,
        problem: 'moved',
        off_mm: Number.isFinite(off) ? Math.round(off) : 0,
      });
  }
  for (const m of seen.values())
    out.push({ id: m.id, kind: m.kind, label: m.label, problem: 'extra', off_mm: 0 });
  return out;
}

export const VIEW_AGREEMENT_COPY = {
  title: "This 3D view doesn't match your plan.",
  body: 'The 2D plan is right. Go back to 2D, or try the 3D view again.',
  /** One line per object, at most three, then "and N more". */
  line: (m: ViewMismatch) =>
    m.problem === 'missing'
      ? `${m.label} is missing in 3D.`
      : m.problem === 'extra'
        ? `${m.label} is in 3D but not in the plan.`
        : `${m.label} is in a different place in 3D.`,
  more: (n: number) => `and ${n} more`,
} as const;
