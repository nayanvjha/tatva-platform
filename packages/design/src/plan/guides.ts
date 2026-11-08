import type { Point } from '../geometry';
import type { PlanSpatialIndex, Rect } from './spatial';

/**
 * Alignment guides (DS-028, D-DS-043): while something moves, find fixed corners (wall ends) and
 * room centres whose x or y lines up with a moving edge or centre, within a tolerance (the
 * canvas passes 12 screen pixels in millimetres, its `SNAP_PX`). Candidates come from the spatial
 * index: a thin band through each moving point, clipped to `extent` (the visible view), so the
 * cost does not grow with the plan. Pure and deterministic.
 */

export interface GuideLine {
  /** 'x': a vertical line at x = `at`; 'y': a horizontal line at y = `at`. */
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export interface GuideResult {
  /** The correction that brings the closest match exactly into line (0 when none). */
  dx: number;
  dy: number;
  lines: GuideLine[];
}

export interface GuideOptions {
  /** Reach in millimetres. */
  tol: number;
  /** Where to look (the visible view). */
  extent: Rect;
  /** Nodes that are moving (never a target). */
  excludeNodes?: ReadonlySet<string>;
  /** Rooms that are moving (their centres are never a target). */
  excludeRooms?: ReadonlySet<string>;
}

/** The moving points worth lining up: the four edges and the centre of a box. */
export function boxGuidePoints(points: readonly Point[]): Point[] {
  if (!points.length) return [];
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  if (x0 === x1 && y0 === y1) return [{ x: x0, y: y0 }];
  return [
    { x: x0, y: y0 },
    { x: x1, y: y1 },
    { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
  ];
}

function roomCentres(index: PlanSpatialIndex, exclude: ReadonlySet<string> | undefined) {
  const out: Point[] = [];
  for (const r of index.analysis.rooms) {
    if (!r.polygon || exclude?.has(r.room.id)) continue;
    const xs = r.polygon.map((p) => p.x);
    const ys = r.polygon.map((p) => p.y);
    out.push({
      x: (Math.min(...xs) + Math.max(...xs)) / 2,
      y: (Math.min(...ys) + Math.max(...ys)) / 2,
    });
  }
  return out;
}

export function alignmentGuides(
  index: PlanSpatialIndex,
  moving: readonly Point[],
  options: GuideOptions,
): GuideResult {
  const { tol, extent, excludeNodes, excludeRooms } = options;
  const none: GuideResult = { dx: 0, dy: 0, lines: [] };
  if (!(tol > 0) || !moving.length) return none;
  const centres = roomCentres(index, excludeRooms);
  const best = {
    x: null as null | { d: number; p: Point; q: Point },
    y: null as null | { d: number; p: Point; q: Point },
  };
  for (const axis of ['x', 'y'] as const) {
    for (const p of moving) {
      const band: Rect =
        axis === 'x'
          ? { x0: p.x - tol, x1: p.x + tol, y0: extent.y0, y1: extent.y1 }
          : { x0: extent.x0, x1: extent.x1, y0: p.y - tol, y1: p.y + tol };
      const targets: Point[] = [];
      for (const w of index.wallsInRect(band)) {
        if (!excludeNodes?.has(w.wall.a)) targets.push(w.a);
        if (!excludeNodes?.has(w.wall.b)) targets.push(w.b);
      }
      for (const c of centres) targets.push(c);
      for (const q of targets) {
        const d = axis === 'x' ? q.x - p.x : q.y - p.y;
        if (Math.abs(d) > tol) continue;
        const cur = best[axis];
        // Closest wins; on a tie the first found (plan order) stays.
        if (!cur || Math.abs(d) < Math.abs(cur.d)) best[axis] = { d, p, q };
      }
    }
  }
  const lines: GuideLine[] = [];
  if (best.x) {
    const { p, q } = best.x;
    lines.push({ axis: 'x', at: q.x, from: Math.min(p.y, q.y), to: Math.max(p.y, q.y) });
  }
  if (best.y) {
    const { p, q } = best.y;
    lines.push({ axis: 'y', at: q.y, from: Math.min(p.x, q.x), to: Math.max(p.x, q.x) });
  }
  return { dx: best.x?.d ?? 0, dy: best.y?.d ?? 0, lines };
}
