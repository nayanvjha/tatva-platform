import type { SceneObject } from '@tatva/contracts';

/**
 * Plan geometry in millimetres. Origin at the room's north-west inner corner, x east, y south.
 * Rotation is clockwise on the plan; at 0 an object's front faces south (+y). All checks are
 * closed-form or polygon based (separating axis theorem); nothing here is learned or estimated.
 */

export interface Point {
  x: number;
  y: number;
}
export type Polygon = readonly Point[];

/** Two shapes that only touch, or overlap by less than this, do not collide (24/04 §4.1). */
export const GEOMETRIC_TOLERANCE_MM = 1;

export function rotatePoint(p: Point, degrees: number): Point {
  const r = (degrees * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/** A rectangle in an object's local frame (centre origin, +y towards its front). */
export interface LocalRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function localRectToPolygon(
  obj: Pick<SceneObject, 'x_mm' | 'y_mm' | 'rotation_deg'>,
  r: LocalRect,
): Polygon {
  const corners: Point[] = [
    { x: r.minX, y: r.minY },
    { x: r.maxX, y: r.minY },
    { x: r.maxX, y: r.maxY },
    { x: r.minX, y: r.maxY },
  ];
  return corners.map((c) => {
    const p = rotatePoint(c, obj.rotation_deg);
    return { x: p.x + obj.x_mm, y: p.y + obj.y_mm };
  });
}

export function footprint(
  obj: Pick<SceneObject, 'x_mm' | 'y_mm' | 'rotation_deg' | 'width_mm' | 'depth_mm'>,
): Polygon {
  const hw = obj.width_mm / 2;
  const hd = obj.depth_mm / 2;
  return localRectToPolygon(obj, { minX: -hw, maxX: hw, minY: -hd, maxY: hd });
}

export function bounds(poly: Polygon): LocalRect {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return { minX, maxX, minY, maxY };
}

function axes(poly: Polygon): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey);
    if (len > 0) out.push({ x: -ey / len, y: ex / len });
  }
  return out;
}

function project(poly: Polygon, axis: Point): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const d = p.x * axis.x + p.y * axis.y;
    min = Math.min(min, d);
    max = Math.max(max, d);
  }
  return [min, max];
}

/**
 * Penetration depth of two convex polygons by the separating axis theorem: 0 when separated or
 * touching, otherwise the smallest overlap along any edge normal.
 */
export function penetration(a: Polygon, b: Polygon): number {
  let smallest = Infinity;
  for (const axis of [...axes(a), ...axes(b)]) {
    const [aMin, aMax] = project(a, axis);
    const [bMin, bMax] = project(b, axis);
    const overlap = Math.min(aMax, bMax) - Math.max(aMin, bMin);
    if (overlap <= 0) return 0;
    smallest = Math.min(smallest, overlap);
  }
  return smallest;
}

export function overlaps(a: Polygon, b: Polygon, tolerance = GEOMETRIC_TOLERANCE_MM): boolean {
  return penetration(a, b) > tolerance;
}

export function pointInPolygon(p: Point, poly: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 0 inside the polygon, else the distance to its nearest edge. */
export function distanceToPolygon(p: Point, poly: Polygon): number {
  if (pointInPolygon(p, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    d = Math.min(d, distanceToSegment(p, poly[i]!, poly[(i + 1) % poly.length]!));
  }
  return d;
}

export function polygonInsideRect(
  poly: Polygon,
  w: number,
  d: number,
  tolerance = GEOMETRIC_TOLERANCE_MM,
) {
  return poly.every(
    (p) => p.x >= -tolerance && p.y >= -tolerance && p.x <= w + tolerance && p.y <= d + tolerance,
  );
}

/** Closed polygon approximating a quarter circle of `radius` around `pivot`, from angle a0 to a1
 * (degrees, plan convention). Used for door leaf sweeps. */
export function sector(pivot: Point, radius: number, a0: number, a1: number, steps = 8): Polygon {
  const pts: Point[] = [pivot];
  for (let i = 0; i <= steps; i++) {
    const a = ((a0 + ((a1 - a0) * i) / steps) * Math.PI) / 180;
    pts.push({ x: pivot.x + radius * Math.cos(a), y: pivot.y + radius * Math.sin(a) });
  }
  return pts;
}

/** Normalises any angle to [0, 360). */
export function normaliseDegrees(deg: number): number {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}
