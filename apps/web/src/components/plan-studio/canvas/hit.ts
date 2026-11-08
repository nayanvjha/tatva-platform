import type { PlanNode } from '@tatva/contracts';
import {
  isIndexFor,
  nearestNodeBrute,
  type PlanAnalysis,
  type PlanSpatialIndex,
  pointAt,
  projectOnWall,
  type WallGeom,
} from '@tatva/design';

/**
 * Snapping and wall look-up for the plan canvas (DS-027). The rules are exactly PS-1's
 * (`Canvas2D.tsx` before DS-027): nodes first, then 0, 45 and 90 degrees or the grid, then a
 * point on a wall line. Only where the candidates come from changed: the spatial index gives the
 * few nodes and walls near the point, in plan order, so "first match wins" is unchanged.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Lookups {
  nearestNode(p: Pt, tol: number): PlanNode | null;
  wallsNear(p: Pt, tol: number): Iterable<WallGeom>;
}

/** Scans every node and wall: the reference, and the fallback when the index is stale. */
export function bruteLookups(nodes: readonly PlanNode[], analysis: PlanAnalysis): Lookups {
  return {
    nearestNode: (p, tol) => nearestNodeBrute(nodes, p, tol),
    wallsNear: () => analysis.walls.values(),
  };
}

let warnedStale = false;

/** The index when it was built from this plan's nodes and analysis; otherwise a full scan. */
export function lookupsFor(
  index: PlanSpatialIndex | null,
  nodes: readonly PlanNode[],
  analysis: PlanAnalysis,
): Lookups {
  if (isIndexFor(index, nodes, analysis)) return index;
  if (!warnedStale && process.env.NODE_ENV !== 'production') {
    warnedStale = true;
    // A development-only note (DS-027 section 12); production builds never reach this line.
    // eslint-disable-next-line no-console
    console.warn('Plan canvas: the spatial index is out of date, so every wall is scanned.');
  }
  return bruteLookups(nodes, analysis);
}

export interface SnapOptions {
  snapOn: boolean;
  /** Snapping reach in millimetres (12 screen pixels). */
  tol: number;
  gridMm: number;
}

/** Snaps a point: existing nodes, then wall lines, then 0/45/90 degrees from `from`, then grid. */
export function snapPoint(
  look: Lookups,
  p: Pt,
  from: Pt | null,
  alt: boolean,
  { snapOn, tol, gridMm }: SnapOptions,
): { p: Pt; label: string | null } {
  if (!snapOn || alt) return { p: { x: Math.round(p.x), y: Math.round(p.y) }, label: null };
  const node = look.nearestNode(p, tol);
  if (node) return { p: { x: node.x_mm, y: node.y_mm }, label: 'corner' };
  let q = { ...p };
  if (from) {
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    const ang = Math.atan2(dy, dx);
    const step = Math.PI / 4;
    const snapped = Math.round(ang / step) * step;
    if (Math.abs(snapped - ang) < (7 * Math.PI) / 180) {
      const L = Math.round(Math.hypot(dx, dy) / gridMm) * gridMm;
      q = { x: from.x + Math.cos(snapped) * L, y: from.y + Math.sin(snapped) * L };
      // Pure axes stay exact.
      if (Math.abs(Math.sin(snapped)) < 1e-9) q.y = from.y;
      if (Math.abs(Math.cos(snapped)) < 1e-9) q.x = from.x;
    }
  } else {
    q = { x: Math.round(p.x / gridMm) * gridMm, y: Math.round(p.y / gridMm) * gridMm };
  }
  // A point on an existing wall line (T-junction).
  for (const w of look.wallsNear(q, tol)) {
    const { t, off } = projectOnWall(w, q);
    if (t > 0 && t < w.length_mm && Math.abs(off) < tol) {
      const on = pointAt(w, t);
      if (!from || Math.abs(on.x - from.x) < 1 || Math.abs(on.y - from.y) < 1 || !snapOn)
        return { p: { x: Math.round(on.x), y: Math.round(on.y) }, label: 'on wall' };
    }
  }
  return { p: { x: Math.round(q.x), y: Math.round(q.y) }, label: null };
}

/** The wall under a point and where along it, for doors and windows. `extra` is 8 screen
 * pixels in millimetres, beyond half the wall's thickness. */
export function wallAt(
  look: Lookups,
  p: Pt,
  extra: number,
): { id: string; t: number; off: number } | null {
  let best: { id: string; t: number; off: number } | null = null;
  for (const w of look.wallsNear(p, extra)) {
    const { t, off } = projectOnWall(w, p);
    const reach = w.wall.thickness_mm / 2 + extra;
    if (
      t >= 0 &&
      t <= w.length_mm &&
      Math.abs(off) <= reach &&
      (!best || Math.abs(off) < Math.abs(best.off))
    )
      best = { id: w.wall.id, t, off };
  }
  return best;
}

/** Extra reach for the wall look-up so a face half a thick wall (up to 1,000 mm) away is found. */
const FACE_REACH_MM = 500;

/**
 * Snapping for the measure and dimension tools (DS-029): a corner first, then the nearest wall
 * face or centre line within reach, then the grid. Alt or snapping off gives the raw point.
 */
export function snapMeasurePoint(
  look: Lookups,
  p: Pt,
  alt: boolean,
  { snapOn, tol, gridMm }: SnapOptions,
): { p: Pt; label: string | null } {
  if (!snapOn || alt) return { p: { x: Math.round(p.x), y: Math.round(p.y) }, label: null };
  const node = look.nearestNode(p, tol);
  if (node) return { p: { x: node.x_mm, y: node.y_mm }, label: 'corner' };
  let best: { d: number; q: Pt; label: string } | null = null;
  for (const w of look.wallsNear(p, tol + FACE_REACH_MM)) {
    const { t, off } = projectOnWall(w, p);
    if (t < 0 || t > w.length_mm) continue;
    const half = w.wall.thickness_mm / 2;
    const n = { x: -w.dir.y, y: w.dir.x };
    const on = pointAt(w, t);
    for (const [target, label] of [
      [0, 'centre line'],
      [half, 'wall face'],
      [-half, 'wall face'],
    ] as const) {
      const d = Math.abs(off - target);
      if (d <= tol && (!best || d < best.d))
        best = { d, q: { x: on.x + n.x * target, y: on.y + n.y * target }, label };
    }
  }
  if (best) return { p: { x: Math.round(best.q.x), y: Math.round(best.q.y) }, label: best.label };
  return {
    p: { x: Math.round(p.x / gridMm) * gridMm, y: Math.round(p.y / gridMm) * gridMm },
    label: null,
  };
}
