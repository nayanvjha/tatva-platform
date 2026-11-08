import type { Point } from '../geometry';
import { lineIntersection } from './robust';

/**
 * Polygon helpers for wall faces and true areas (DS-014). Pure, small and allocation-light:
 * offsetting a ring of wall centre lines by half each wall's thickness, clipping by half-planes and
 * convex shapes, and the overlap area of two simple polygons. Every join rule here is the one
 * `faces.ts` uses at a wall vertex, so a room's inside outline meets its walls' faces exactly.
 */

/** A mitre whose point lies further from the vertex than this many times the thicker wall's
 * thickness is bevelled instead (D-DS-110: a Tatva ASSUMPTION, a common CAD default range). */
export const MITRE_LIMIT_FACTOR = 3;
/** Two face lines within this many degrees of parallel are treated as parallel (a straight
 * continuation, with a square step when the thicknesses differ). */
export const PARALLEL_FACE_DEG = 0.5;

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const SIN_PARALLEL = Math.sin((PARALLEL_FACE_DEG * Math.PI) / 180);

/** Left normal of a direction in maths axes: (x, y) turned a quarter anticlockwise. */
export const leftNormal = (d: Point): Point => ({ x: -d.y, y: d.x });

export function unit(d: Point): Point {
  const l = Math.hypot(d.x, d.y);
  return l === 0 ? { x: 0, y: 0 } : { x: d.x / l, y: d.y / l };
}

/** Signed area, positive when the ring runs anticlockwise in maths axes. */
export function ringArea(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function ringPerimeter(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

/** Drops consecutive points closer than `eps` (and a closing repeat of the first point). */
export function dedupe(poly: readonly Point[], eps = 1e-6): Point[] {
  const out: Point[] = [];
  for (const p of poly) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > eps) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0]!;
    const b = out[out.length - 1]!;
    if (Math.hypot(a.x - b.x, a.y - b.y) > eps) break;
    out.pop();
  }
  return out;
}

/**
 * Offsets a closed ring of wall centre lines: segment i (points[i] to points[i + 1]) moves by
 * `half[i]` to its left (`side` 'left') or right. Neighbouring offset lines meet at their
 * intersection, with the face-join rules (D-DS-110):
 * - parallel and continuing: one point, or a square step of two points when the halves differ;
 * - folding straight back: two points (a square end);
 * - on the outside of a turn, a mitre further than `MITRE_LIMIT_FACTOR` times the thicker wall
 *   from the corner becomes a bevel of two points;
 * - otherwise the intersection.
 */
export function offsetRing(
  points: readonly Point[],
  half: readonly number[],
  side: 'left' | 'right',
): Point[] {
  const n = points.length;
  if (n < 3) return [];
  const s = side === 'left' ? 1 : -1;
  const dirs = points.map((p, i) => unit(sub(points[(i + 1) % n]!, p)));
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const k = (i - 1 + n) % n;
    const P = points[i]!;
    const d0 = dirs[k]!;
    const d1 = dirs[i]!;
    const h0 = half[k]!;
    const h1 = half[i]!;
    const n0 = mul(leftNormal(d0), s);
    const n1 = mul(leftNormal(d1), s);
    const a = add(P, mul(n0, h0));
    const b = add(P, mul(n1, h1));
    const c = cross(d0, d1);
    if (Math.abs(c) < SIN_PARALLEL) {
      if (dot(d0, d1) > 0 && Math.abs(h0 - h1) < 1e-9) out.push(a);
      else out.push(a, b);
      continue;
    }
    const x = lineIntersection(a, d0, b, d1, PARALLEL_FACE_DEG);
    if (!x) {
      out.push(a, b);
      continue;
    }
    // The offset side is the outside of this turn when the ring turns away from it.
    const outer = s > 0 ? c < 0 : c > 0;
    const far = Math.hypot(x.x - P.x, x.y - P.y) > MITRE_LIMIT_FACTOR * 2 * Math.max(h0, h1);
    if (outer && far) out.push(a, b);
    else out.push(x);
  }
  return dedupe(out);
}

/** Keeps the part of `poly` where dot(p - origin, normal) >= 0 (Sutherland and Hodgman). */
export function clipHalfPlane(poly: readonly Point[], origin: Point, normal: Point): Point[] {
  const out: Point[] = [];
  const n = poly.length;
  if (!n) return out;
  const f = (p: Point) => dot(sub(p, origin), normal);
  for (let i = 0; i < n; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % n]!;
    const fp = f(p);
    const fq = f(q);
    if (fp >= 0) out.push(p);
    if (fp >= 0 !== fq >= 0) {
      const t = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return dedupe(out);
}

/** `subject` (any simple polygon) clipped to a convex polygon `clip`. The area of the result is
 * the overlap area. */
export function clipConvex(subject: readonly Point[], clip: readonly Point[]): Point[] {
  const sign = ringArea(clip) >= 0 ? 1 : -1;
  let out: Point[] = [...subject];
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!;
    const b = clip[(i + 1) % clip.length]!;
    out = clipHalfPlane(out, a, mul(leftNormal(sub(b, a)), sign));
  }
  return out;
}

/** Overlap area of `subject` (any simple polygon) and a convex polygon. */
export function convexOverlapArea(subject: readonly Point[], convex: readonly Point[]): number {
  const c = clipConvex(subject, convex);
  return c.length < 3 ? 0 : Math.abs(ringArea(c));
}

/** Triangles of a simple polygon by ear clipping (orientation-free). */
export function triangulatePolygon(poly: readonly Point[]): Point[][] {
  const pts = dedupe(poly);
  if (pts.length < 3) return [];
  const sign = ringArea(pts) >= 0 ? 1 : -1;
  const idx = pts.map((_, i) => i);
  const tris: Point[][] = [];
  const inTri = (p: Point, a: Point, b: Point, c: Point) => {
    const d1 = cross(sub(b, a), sub(p, a)) * sign;
    const d2 = cross(sub(c, b), sub(p, b)) * sign;
    const d3 = cross(sub(a, c), sub(p, c)) * sign;
    return d1 > 1e-9 && d2 > 1e-9 && d3 > 1e-9;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 10_000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = pts[idx[(i - 1 + idx.length) % idx.length]!]!;
      const b = pts[idx[i]!]!;
      const c = pts[idx[(i + 1) % idx.length]!]!;
      const turn = cross(sub(b, a), sub(c, b)) * sign;
      if (turn < -1e-9) continue;
      if (Math.abs(turn) <= 1e-9) {
        // A straight corner adds nothing: drop it.
        idx.splice(i, 1);
        cut = true;
        break;
      }
      let ear = true;
      for (const j of idx) {
        const p = pts[j]!;
        if (p === a || p === b || p === c) continue;
        if (inTri(p, a, b, c)) {
          ear = false;
          break;
        }
      }
      if (!ear) continue;
      tris.push([a, b, c]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) tris.push(idx.map((i) => pts[i]!));
  return tris;
}

/** Overlap area of two simple polygons (either may be non-convex): the sum over the second's
 * triangles of their convex overlap with the first. */
export function polygonOverlapArea(a: readonly Point[], b: readonly Point[]): number {
  let s = 0;
  for (const t of triangulatePolygon(b)) s += convexOverlapArea(a, t);
  return s;
}

/** A rectangle `width` by `depth` round `centre`, turned `rotationDeg` anticlockwise on screen
 * (D-DS-105: the plan's y points down the sheet, so screen-anticlockwise is maths-clockwise). */
export function rectAround(
  centre: Point,
  width: number,
  depth: number,
  rotationDeg: number,
): Point[] {
  const a = (-rotationDeg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const w = width / 2;
  const d = depth / 2;
  return [
    [-w, -d],
    [w, -d],
    [w, d],
    [-w, d],
  ].map(([x, y]) => ({ x: centre.x + x! * c - y! * s, y: centre.y + x! * s + y! * c }));
}
