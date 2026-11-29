import type { Point } from '../geometry';
import { pointAt, projectOnWall, type WallGeom } from './analyse';
import { directionDeg } from './polygon';
import { lineAngleDeg, lineIntersection } from './robust';

/**
 * Snapping for drawing walls (DS-013 sub-task 11, D-DS-107). Pure, so the canvas and the tests
 * run the same rules. In order:
 * 1. an existing corner (node);
 * 2. where the drawing line (the angle step or a parallel or square line from the chain's last
 *    corner) meets an existing wall;
 * 3. a point on an existing wall at any angle (PS-1 allowed only square results);
 * 4. parallel or square to an existing wall within 3 degrees, labelled with the wall;
 * 5. the angle step from the last corner (15, 45 or 90 degrees, or off);
 * 6. the grid (a first corner) or the raw point (a later corner off every step).
 * Lengths along a snapped line are whole grid steps, as in PS-1. Alt (or snapping off) gives the
 * raw point. With the default 45 degree step, a square plan snaps exactly as PS-1 did.
 */

/** Degrees within which a drawing line counts as parallel or square to a wall. */
export const PARALLEL_SNAP_DEG = 3;
/** The angle step choices; `null` is off. 45 is the default (PS-1). */
export const ANGLE_STEPS = [15, 45, 90] as const;
export type AngleStep = (typeof ANGLE_STEPS)[number] | null;
export const DEFAULT_ANGLE_STEP: AngleStep = 45;

export interface SnapNode {
  id: string;
  x_mm: number;
  y_mm: number;
}

/** Fast look-ups (the canvas's spatial index); without them every node and wall is scanned. */
export interface SnapLookups {
  nearestNode(p: Point, tol: number): SnapNode | null;
  wallsNear(p: Point, tol: number): Iterable<WallGeom>;
}

export interface SnapInput {
  p: Point;
  /** The chain's last corner, or null for a first corner. */
  from: Point | null;
  nodes: readonly SnapNode[];
  /** Every wall, in plan order (first match wins). */
  walls: Iterable<WallGeom>;
  gridMm: number;
  angleStepDeg: AngleStep;
  /** Snapping reach in millimetres. */
  tolMm: number;
  snapOn?: boolean;
  /** Alt held: no snapping. */
  alt?: boolean;
  lookups?: SnapLookups;
}

export type SnapKind =
  'none' | 'node' | 'intersection' | 'on_wall' | 'parallel' | 'perpendicular' | 'angle' | 'grid';

export interface SnapResult {
  point: Point;
  /** Words for the status line ("corner", "on wall w3", "parallel to wall w3"), or null. */
  label: string | null;
  kind: SnapKind;
  wall_id: string | null;
  /** Direction from `from` to the point (D-DS-105), or null for a first corner. */
  angle_deg: number | null;
}

function nearestNodeBrute(nodes: readonly SnapNode[], p: Point, tol: number): SnapNode | null {
  let best: SnapNode | null = null;
  let bestD = Infinity;
  for (const n of nodes) {
    const d = Math.hypot(n.x_mm - p.x, n.y_mm - p.y);
    if (d < tol && d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

const round = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** A drawing line from `from` towards p: parallel or square to a wall, else the angle step. */
function drawingLine(
  p: Point,
  from: Point,
  walls: Iterable<WallGeom>,
  step: AngleStep,
): { dir: Point; kind: 'parallel' | 'perpendicular' | 'angle'; wall: WallGeom | null } | null {
  const d = { x: p.x - from.x, y: p.y - from.y };
  if (Math.hypot(d.x, d.y) < 1) return null;
  let best: { dev: number; dir: Point; kind: 'parallel' | 'perpendicular'; wall: WallGeom } | null =
    null;
  for (const w of walls) {
    const a = lineAngleDeg(d, w.dir);
    for (const [dev, base, kind] of [
      [a, w.dir, 'parallel'],
      [90 - a, { x: -w.dir.y, y: w.dir.x }, 'perpendicular'],
    ] as const) {
      if (dev > PARALLEL_SNAP_DEG || (best && dev >= best.dev)) continue;
      const s = base.x * d.x + base.y * d.y >= 0 ? 1 : -1;
      best = { dev, dir: { x: base.x * s, y: base.y * s }, kind, wall: w };
    }
  }
  if (best) return best;
  if (step === null) return null;
  const ang = Math.atan2(d.y, d.x);
  const stepRad = (step * Math.PI) / 180;
  const window = (Math.min(7, step / 3) * Math.PI) / 180;
  const snapped = Math.round(ang / stepRad) * stepRad;
  if (Math.abs(snapped - ang) >= window) return null;
  return { dir: { x: Math.cos(snapped), y: Math.sin(snapped) }, kind: 'angle', wall: null };
}

/** Snaps a drawing point (D-DS-107); see the module comment for the order. */
export function snapPlanPoint(input: SnapInput): SnapResult {
  const { p, from, gridMm, tolMm: tol } = input;
  const angleOf = (q: Point) =>
    from && (q.x !== from.x || q.y !== from.y)
      ? directionDeg({ x: q.x - from.x, y: q.y - from.y })
      : null;
  const done = (q: Point, kind: SnapKind, label: string | null, wall: string | null) => {
    const point = round(q);
    return { point, kind, label, wall_id: wall, angle_deg: angleOf(point) };
  };
  if (input.snapOn === false || input.alt) return done(p, 'none', null, null);
  // Read the walls once: an iterator (such as a Map's values) can only be walked once.
  const walls = [...input.walls];
  const nearestNode = (q: Point) =>
    input.lookups ? input.lookups.nearestNode(q, tol) : nearestNodeBrute(input.nodes, q, tol);
  const wallsNear = (q: Point) => (input.lookups ? input.lookups.wallsNear(q, tol) : walls);

  // 1. A corner.
  const node = nearestNode(p);
  if (node) return done({ x: node.x_mm, y: node.y_mm }, 'node', 'corner', null);

  // The point on the drawing line (whole grid steps along it), or the grid for a first corner.
  const line = from ? drawingLine(p, from, walls, input.angleStepDeg) : null;
  let q: Point;
  if (line && from) {
    const L = Math.round(Math.hypot(p.x - from.x, p.y - from.y) / gridMm) * gridMm;
    q = { x: from.x + line.dir.x * L, y: from.y + line.dir.y * L };
    // Pure axes stay exact.
    if (Math.abs(line.dir.y) < 1e-9) q.y = from.y;
    if (Math.abs(line.dir.x) < 1e-9) q.x = from.x;
  } else if (from) {
    q = { ...p };
  } else {
    q = { x: Math.round(p.x / gridMm) * gridMm, y: Math.round(p.y / gridMm) * gridMm };
  }

  // 2 and 3. A wall near the snapped point: where the drawing line meets it, or the point on it.
  for (const w of wallsNear(q)) {
    const { t, off } = projectOnWall(w, q);
    if (!(t > 0 && t < w.length_mm && Math.abs(off) < tol)) continue;
    if (line && from) {
      const x = lineIntersection(from, line.dir, w.a, w.dir, 0.5);
      if (x) {
        const tx = projectOnWall(w, x).t;
        if (tx >= 0 && tx <= w.length_mm)
          return done(x, 'intersection', `on wall ${w.wall.id}`, w.wall.id);
        continue;
      }
    }
    return done(pointAt(w, t), 'on_wall', `on wall ${w.wall.id}`, w.wall.id);
  }
  // 3 (again, for the raw point): a wall under the pointer itself beats a step that moved away.
  if (line && from) {
    for (const w of wallsNear(p)) {
      const { t, off } = projectOnWall(w, p);
      if (t > 0 && t < w.length_mm && Math.abs(off) < tol)
        return done(pointAt(w, t), 'on_wall', `on wall ${w.wall.id}`, w.wall.id);
    }
  }
  // 4 and 5. The drawing line itself.
  if (line) {
    if (line.kind === 'angle') return done(q, 'angle', null, null);
    const id = line.wall!.wall.id;
    return done(
      q,
      line.kind,
      `${line.kind === 'parallel' ? 'parallel' : 'perpendicular'} to wall ${id}`,
      id,
    );
  }
  // 6. The grid for a first corner, else the raw point.
  return done(q, from ? 'none' : 'grid', null, null);
}

/** W1.04: a corner placed from a typed length and angle, and where it would be exactly. */
export interface TypedCorner {
  /** The corner in whole millimetres, as stored. */
  point: Point;
  /** The exact (unrounded) corner; the next typed corner in a chain is measured from it. */
  exact: Point;
}

/**
 * W1.04: the next corner of a typed chain (DS-013 sub-task 12). `from` is the corner as stored
 * (whole mm) and `exactFrom` where the chain really is (the previous `exact`; `from` itself for
 * the first corner, or after any corner placed by a click). The exact corner is measured from
 * `exactFrom`, so rounding never builds up along a chain. The stored corner is the whole-mm point
 * nearest the exact one, among those within 1 mm of it, whose distance from `from` rounds to the
 * typed length (so the wall reads what was typed); when none does, the point nearest the exact
 * one. Pure axes stay exact.
 */
export function typedCorner(
  from: Point,
  lengthMm: number,
  deg: number,
  exactFrom: Point = from,
): TypedCorner {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const exact = {
    x: exactFrom.x + (Math.abs(c) < 1e-12 ? 0 : c) * lengthMm,
    y: exactFrom.y - (Math.abs(s) < 1e-12 ? 0 : s) * lengthMm,
  };
  const near = { x: Math.round(exact.x), y: Math.round(exact.y) };
  let best: Point | null = null;
  let bestD = Infinity;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      const p = { x: near.x + dx, y: near.y + dy };
      const d = Math.hypot(p.x - exact.x, p.y - exact.y);
      if (d > 1) continue;
      if (Math.abs(Math.hypot(p.x - from.x, p.y - from.y) - lengthMm) >= 0.5) continue;
      if (d < bestD - 1e-9) {
        best = p;
        bestD = d;
      }
    }
  return { point: best ?? near, exact };
}

/**
 * The next corner at a typed length and angle from `from` (DS-013 sub-task 12): `deg` is the
 * D-DS-105 angle (anticlockwise on screen from +x). Whole millimetres; pure axes stay exact.
 * W1.04: a chain passes the previous exact corner as `exactFrom` (see `typedCorner`).
 */
export function pointAtLengthAndAngle(
  from: Point,
  lengthMm: number,
  deg: number,
  exactFrom?: Point,
): Point {
  return typedCorner(from, lengthMm, deg, exactFrom).point;
}
