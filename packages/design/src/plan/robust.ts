import type { Point } from '../geometry';

/**
 * Robust plane geometry for the plan engine (DS-013). Every test that decides topology (is this
 * point on that line, do these walls overlap, are these two points one corner) is a distance test
 * in millimetres with a named tolerance, never a raw floating-point comparison or an angle test on
 * unit vectors (D-DS-100). Pure and allocation-light; nothing here knows about plans.
 */

/** Below this distance a point counts as on a line in `orient` (floating-point noise only). */
export const ORIENT_EPSILON_MM = 1e-6;
/** A simplified polygon drops a corner that lies within this distance of the chord between its
 * neighbours (D-DS-103). */
export const SIMPLIFY_TOLERANCE_MM = 1;
/** A corner counts as square when it is within this many degrees of 90 (D-DS-103). */
export const RIGHT_ANGLE_TOLERANCE_DEG = 0.5;
/** Two lines closer than this many degrees to parallel do not meet usefully (stretch refusals). */
export const PARALLEL_TOLERANCE_DEG = 1;

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const dist = (a: Point, b: Point) => {
  // Math.sqrt rather than Math.hypot: the same result here and much faster in V8.
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
};

/**
 * Which side of the line a to b the point c lies: 1 left (anticlockwise in maths axes), -1 right,
 * 0 on the line. "On" means within `tolMm` of the line: the signed area is divided by the length
 * of a to b, so the tolerance is a distance whatever the segment's length.
 */
export function orient(a: Point, b: Point, c: Point, tolMm = ORIENT_EPSILON_MM): -1 | 0 | 1 {
  const len = dist(a, b);
  if (len === 0) return dist(a, c) <= tolMm ? 0 : 1;
  const d = cross(sub(b, a), sub(c, a)) / len;
  if (Math.abs(d) <= tolMm) return 0;
  return d > 0 ? 1 : -1;
}

/** Distance from p to the infinite line through a and b (to a when a equals b). */
export function distanceToLine(p: Point, a: Point, b: Point): number {
  const len = dist(a, b);
  if (len === 0) return dist(p, a);
  return Math.abs(cross(sub(b, a), sub(p, a))) / len;
}

/** Distance along a to b (from a) of the foot of p, not clamped. */
export function along(p: Point, a: Point, b: Point): number {
  const len = dist(a, b);
  if (len === 0) return 0;
  return dot(sub(p, a), sub(b, a)) / len;
}

/** Distance from p to the segment a to b. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const len = dist(a, b);
  if (len === 0) return dist(p, a);
  const t = Math.max(0, Math.min(len, along(p, a, b)));
  return dist(p, { x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len });
}

/** How two segments meet (D-DS-100). Distances `t` are along p (from p1), `u` along q (from q1). */
export type SegmentRelation =
  | { kind: 'none' }
  /** The segments cross away from their ends. */
  | { kind: 'point'; t: number; u: number }
  /** An end of one lies within tolerance of the other (a T-junction, a shared corner, a gap
   * smaller than the tolerance, or collinear walls meeting end to end). */
  | { kind: 'touch'; t: number; u: number }
  /** Collinear within tolerance and sharing a span longer than the tolerance: `t0` to `t1` on p,
   * `u0` to `u1` on q (each ascending). */
  | { kind: 'overlap'; t0: number; t1: number; u0: number; u1: number };

/**
 * Classifies two segments with one distance tolerance.
 * - Collinear is a distance test: both ends of one segment lie within `tolMm` of the other's line.
 *   Collinear segments overlap when they share more than `tolMm`, touch when their spans meet
 *   within `tolMm`, else nothing.
 * - Otherwise an end lying within `tolMm` of the other segment is a touch (the nearest end wins,
 *   so a wall stopping 1.5 mm short of another joins it at its foot).
 * - Otherwise a crossing inside both segments is a point.
 */
export function classifySegments(
  p1: Point,
  p2: Point,
  q1: Point,
  q2: Point,
  tolMm: number,
): SegmentRelation {
  const lp = dist(p1, p2);
  const lq = dist(q1, q2);
  const qOnP = distanceToLine(q1, p1, p2) <= tolMm && distanceToLine(q2, p1, p2) <= tolMm;
  const pOnQ = distanceToLine(p1, q1, q2) <= tolMm && distanceToLine(p2, q1, q2) <= tolMm;
  if (qOnP || pOnQ) {
    // Measure along the longer segment, so the shorter one's direction does not matter.
    const pLonger = lp >= lq;
    const [a1, a2, b1, b2] = pLonger ? [p1, p2, q1, q2] : [q1, q2, p1, p2];
    const la = pLonger ? lp : lq;
    const s1 = along(b1, a1, a2);
    const s2 = along(b2, a1, a2);
    const lo = Math.max(0, Math.min(s1, s2));
    const hi = Math.min(la, Math.max(s1, s2));
    if (hi - lo < -tolMm) return { kind: 'none' };
    const at = (s: number): Point => ({
      x: a1.x + ((a2.x - a1.x) * s) / (la || 1),
      y: a1.y + ((a2.y - a1.y) * s) / (la || 1),
    });
    const onB = (s: number) => Math.max(0, Math.min(pLonger ? lq : lp, along(at(s), b1, b2)));
    if (hi - lo > tolMm) {
      const [x0, x1] = [onB(lo), onB(hi)].sort((m, n) => m - n) as [number, number];
      return pLonger
        ? { kind: 'overlap', t0: lo, t1: hi, u0: x0, u1: x1 }
        : { kind: 'overlap', t0: x0, t1: x1, u0: lo, u1: hi };
    }
    const mid = Math.max(0, Math.min(la, (lo + hi) / 2));
    return pLonger
      ? { kind: 'touch', t: mid, u: onB(mid) }
      : { kind: 'touch', t: onB(mid), u: mid };
  }
  // Ends within tolerance of the other segment: the nearest one wins (fixed order on ties).
  const ends: [number, number, number][] = [
    [distanceToSegment(p1, q1, q2), 0, clamp(along(p1, q1, q2), lq)],
    [distanceToSegment(p2, q1, q2), lp, clamp(along(p2, q1, q2), lq)],
    [distanceToSegment(q1, p1, p2), clamp(along(q1, p1, p2), lp), 0],
    [distanceToSegment(q2, p1, p2), clamp(along(q2, p1, p2), lp), lq],
  ];
  let best: [number, number, number] | null = null;
  for (const e of ends) if (e[0] <= tolMm && (!best || e[0] < best[0])) best = e;
  if (best) return { kind: 'touch', t: best[1], u: best[2] };
  const r = sub(p2, p1);
  const s = sub(q2, q1);
  const den = cross(r, s);
  if (den === 0) return { kind: 'none' };
  const qp = sub(q1, p1);
  const tf = cross(qp, s) / den;
  const uf = cross(qp, r) / den;
  if (tf < 0 || tf > 1 || uf < 0 || uf > 1) return { kind: 'none' };
  return { kind: 'point', t: tf * lp, u: uf * lq };
}

function clamp(v: number, hi: number): number {
  return Math.max(0, Math.min(hi, v));
}

/**
 * Merges points closer than a tolerance into one vertex (D-DS-101). A hash grid with cells two
 * tolerances wide finds the candidates; a point joins the nearest existing vertex within the
 * tolerance (the earliest on a tie), else it starts a new one. The first point inserted is the
 * vertex's position, so the result depends only on insertion order, which callers fix (the plan
 * analysis inserts in wall id order). Two points 0.4 mm apart either side of a half millimetre
 * are one vertex, which whole-millimetre string keys could not promise.
 */
export class VertexIndex {
  readonly points: Point[] = [];
  readonly keys: string[] = [];
  /** Buckets by a 30-bit hash of the cell (small integers stay fast map keys); a bucket may hold
   * several cells, which the distance test sorts out. */
  private readonly cells = new Map<number, number[]>();
  private readonly used = new Set<string>();

  constructor(readonly tolMm: number) {}

  private static code(cx: number, cy: number): number {
    return (Math.imul(cx, 73_856_093) ^ Math.imul(cy, 19_349_663)) & 0x3fffffff;
  }

  /** The vertex within tolerance of p, or -1. Cells are two tolerances wide, so the disc of
   * radius one tolerance round p touches at most the 2 by 2 block of cells nearest p. */
  find(p: Point): number {
    const size = 2 * this.tolMm;
    const fx = p.x / size;
    const fy = p.y / size;
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    const x0 = fx - cx < 0.5 ? cx - 1 : cx;
    const y0 = fy - cy < 0.5 ? cy - 1 : cy;
    const tol2 = this.tolMm * this.tolMm;
    let best = -1;
    let bestD = Infinity;
    for (let gx = x0; gx <= x0 + 1; gx++) {
      for (let gy = y0; gy <= y0 + 1; gy++) {
        const bucket = this.cells.get(VertexIndex.code(gx, gy));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const i = bucket[k]!;
          const q = this.points[i]!;
          const ex = p.x - q.x;
          const ey = p.y - q.y;
          const d = ex * ex + ey * ey;
          if (d <= tol2 && (d < bestD || (d === bestD && i < best))) {
            best = i;
            bestD = d;
          }
        }
      }
    }
    return best;
  }

  /** The vertex p belongs to, adding a new one when none is within tolerance. */
  add(p: Point): number {
    const hit = this.find(p);
    if (hit >= 0) return hit;
    const i = this.points.length;
    this.points.push(p);
    // A readable key: the whole-millimetre position, made unique if two vertices share it.
    let k = `${Math.round(p.x)},${Math.round(p.y)}`;
    if (this.used.has(k)) k = `${k}#${i}`;
    this.used.add(k);
    this.keys.push(k);
    const size = 2 * this.tolMm;
    const code = VertexIndex.code(Math.floor(p.x / size), Math.floor(p.y / size));
    const list = this.cells.get(code);
    if (list) list.push(i);
    else this.cells.set(code, [i]);
    return i;
  }
}

/** Orders element ids naturally ("w2" before "w10"), so a canonical order matches the order
 * ids were made in. Used to make the analysis independent of array order (D-DS-101). */
export function compareIds(a: string, b: string): number {
  const ra = /^(\D*)(\d+)$/.exec(a);
  const rb = /^(\D*)(\d+)$/.exec(b);
  if (ra && rb && ra[1] === rb[1]) {
    const d = Number(ra[2]) - Number(rb[2]);
    if (d !== 0) return d;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Signed area (positive when the polygon runs anticlockwise in maths axes). */
export function polygonArea(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** The convex hull, anticlockwise in maths axes (Andrew's monotone chain). */
export function convexHull(points: readonly Point[]): Point[] {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const turn = (o: Point, a: Point, b: Point) => cross(sub(a, o), sub(b, o));
  const lower: Point[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && turn(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0)
      lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && turn(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0)
      upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * The least width of a polygon (D-DS-102): the smallest distance between two parallel lines that
 * hold the whole polygon, found on its convex hull by rotating calipers (the least width is always
 * reached with one line along a hull edge). Exact for convex rooms at any angle; for a non-convex
 * room it is the width of its hull, so narrow parts inside can be narrower.
 */
export function polygonMinWidth(poly: readonly Point[]): number {
  const hull = convexHull(poly);
  if (hull.length < 3) return 0;
  let best = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]!;
    const b = hull[(i + 1) % hull.length]!;
    let far = 0;
    for (const p of hull) far = Math.max(far, distanceToLine(p, a, b));
    best = Math.min(best, far);
  }
  return best;
}

/** Drops corners within `tolMm` of the chord between their neighbours (D-DS-103). */
export function simplifyPolygon(poly: readonly Point[], tolMm = SIMPLIFY_TOLERANCE_MM): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i - 1 + poly.length) % poly.length]!;
    const b = poly[i]!;
    const c = poly[(i + 1) % poly.length]!;
    if (distanceToSegment(b, a, c) > tolMm) out.push(b);
  }
  return out;
}

/** Interior-agnostic corner turns in degrees, 0 to 180 (the angle between the two sides). */
export function cornerAngles(poly: readonly Point[]): number[] {
  return poly.map((b, i) => {
    const a = poly[(i - 1 + poly.length) % poly.length]!;
    const c = poly[(i + 1) % poly.length]!;
    const u = sub(a, b);
    const v = sub(c, b);
    return (Math.atan2(Math.abs(cross(u, v)), dot(u, v)) * 180) / Math.PI;
  });
}

/** Whether every turn of the polygon goes the same way (collinear corners ignored). */
export function isConvex(poly: readonly Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = poly[(i + 2) % poly.length]!;
    const o = orient(a, b, c, SIMPLIFY_TOLERANCE_MM);
    if (o === 0) continue;
    if (sign === 0) sign = o;
    else if (o !== sign) return false;
  }
  return true;
}

/** Whether any two sides that are not neighbours touch or cross (and neighbours fold back). */
export function selfIntersects(poly: readonly Point[]): boolean {
  const n = poly.length;
  if (n < 3) return true;
  for (let i = 0; i < n; i++) {
    const a1 = poly[i]!;
    const a2 = poly[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      const b1 = poly[j]!;
      const b2 = poly[(j + 1) % n]!;
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (adjacent) {
        // Neighbours share one corner; they fold back if the far end lies on the other side.
        const shared = j === i + 1 ? a2 : a1;
        const other = j === i + 1 ? b2 : b1;
        const mine = j === i + 1 ? a1 : a2;
        if (orient(mine, shared, other, ORIENT_EPSILON_MM) === 0) {
          if (along(other, shared, mine) > 0) return true;
        }
        continue;
      }
      if (segmentsMeet(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function segmentsMeet(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d1 = orient(q1, q2, p1);
  const d2 = orient(q1, q2, p2);
  const d3 = orient(p1, p2, q1);
  const d4 = orient(p1, p2, q2);
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  const on = (a: Point, b: Point, c: Point) => distanceToSegment(c, a, b) <= ORIENT_EPSILON_MM;
  return on(q1, q2, p1) || on(q1, q2, p2) || on(p1, p2, q1) || on(p1, p2, q2);
}

/** Where the line through p with direction d meets the line through q with direction e, or null
 * when they are within `parallelDeg` of parallel. Directions need not be unit length. */
export function lineIntersection(
  p: Point,
  d: Point,
  q: Point,
  e: Point,
  parallelDeg = PARALLEL_TOLERANCE_DEG,
): Point | null {
  const den = cross(d, e);
  const ld = Math.hypot(d.x, d.y);
  const le = Math.hypot(e.x, e.y);
  if (ld === 0 || le === 0) return null;
  if (Math.abs(den) / (ld * le) < Math.sin((parallelDeg * Math.PI) / 180)) return null;
  const s = cross(sub(q, p), e) / den;
  return { x: p.x + d.x * s, y: p.y + d.y * s };
}

/** The angle between two directions, 0 to 90 degrees, ignoring which way each points. */
export function lineAngleDeg(d: Point, e: Point): number {
  const a = Math.atan2(Math.abs(cross(d, e)), Math.abs(dot(d, e)));
  return (a * 180) / Math.PI;
}
