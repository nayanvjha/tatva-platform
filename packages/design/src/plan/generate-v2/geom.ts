import { type Point, pointInPolygon } from '../../geometry';

/**
 * Small polygon helpers for generator v2 (DS-019). Plain arithmetic, no library. Rooms are laid
 * out as axis-aligned cells and then cut by the envelope with `clipToRect` (the envelope clipped
 * by each cell: Sutherland and Hodgman, with the cell as the convex window), so a room along an
 * angled or stepped boundary becomes a polygon.
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const rectW = (r: Rect) => r.x1 - r.x0;
export const rectH = (r: Rect) => r.y1 - r.y0;

export function polyArea(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

export function bbox(poly: readonly Point[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

/** True when the polygon is the axis rectangle `r` (corners in any order, collinear points ok). */
export function isAxisRect(poly: readonly Point[]): boolean {
  const b = bbox(poly);
  return (
    poly.every((p) => p.x === b.x0 || p.x === b.x1 || p.y === b.y0 || p.y === b.y1) &&
    Math.abs(polyArea(poly) - rectW(b) * rectH(b)) < 1
  );
}

/**
 * The point where the segment p-q meets the axis line (`axis` x or y at `at`), worked out from the
 * endpoints in a fixed order so the two cells on either side of a cut get the same rounded point.
 */
function cutPoint(p: Point, q: Point, axis: 'x' | 'y', at: number): Point {
  const [a, b] = p.x < q.x || (p.x === q.x && p.y <= q.y) ? [p, q] : [q, p];
  if (axis === 'x') {
    const t = (at - a.x) / (b.x - a.x);
    return { x: at, y: Math.round(a.y + t * (b.y - a.y)) };
  }
  const t = (at - a.y) / (b.y - a.y);
  return { x: Math.round(a.x + t * (b.x - a.x)), y: at };
}

function clipAxis(poly: Point[], axis: 'x' | 'y', at: number, keepAbove: boolean): Point[] {
  const out: Point[] = [];
  const n = poly.length;
  const inside = (p: Point) => (keepAbove ? p[axis] >= at : p[axis] <= at);
  for (let i = 0; i < n; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % n]!;
    const pin = inside(p);
    const qin = inside(q);
    if (pin) out.push(p);
    if (pin !== qin && p[axis] !== at && q[axis] !== at) out.push(cutPoint(p, q, axis, at));
  }
  return out;
}

/** Removes repeated corners and corners on a straight line between their neighbours. */
export function tidy(poly: readonly Point[]): Point[] {
  let pts = poly.filter((p, i) => {
    const q = poly[(i + 1) % poly.length]!;
    return p.x !== q.x || p.y !== q.y;
  });
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length]!;
      const b = pts[i]!;
      const c = pts[(i + 1) % pts.length]!;
      const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      const len = Math.hypot(c.x - a.x, c.y - a.y);
      if (Math.abs(cr) <= 0.5 * Math.max(1, len)) {
        // Only drop a corner that lies between its neighbours (not a spike back on itself).
        const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
        if (dot >= 0) {
          pts = pts.filter((_, j) => j !== i);
          changed = true;
          break;
        }
      }
    }
  }
  return pts;
}

/** The part of `poly` inside the rectangle `r` (empty when none). */
export function clipToRect(poly: readonly Point[], r: Rect): Point[] {
  let p: Point[] = [...poly];
  p = clipAxis(p, 'x', r.x0, true);
  if (p.length) p = clipAxis(p, 'x', r.x1, false);
  if (p.length) p = clipAxis(p, 'y', r.y0, true);
  if (p.length) p = clipAxis(p, 'y', r.y1, false);
  return p.length >= 3 ? tidy(p) : [];
}

/**
 * True when a clipped piece is one simple polygon: Sutherland and Hodgman joins separate pieces
 * with zero-width bridges along the window's sides, which show up as edges running back over
 * each other.
 */
export function isSinglePiece(poly: readonly Point[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = poly[j]!;
      const d = poly[(j + 1) % n]!;
      if (collinearOverlap(a, b, c, d) > 1) return false;
    }
  }
  return true;
}

/** Length along which two segments lie on the same line and overlap (0 when they do not). */
export function collinearOverlap(a: Point, b: Point, c: Point, d: Point): number {
  // Fast paths for two horizontal or two vertical sides (most cells are rectangles).
  if (a.y === b.y && c.y === d.y) {
    if (Math.abs(a.y - c.y) > 1.5) return 0;
    const lo = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
    const hi = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
    return hi > lo ? hi - lo : 0;
  }
  if (a.x === b.x && c.x === d.x) {
    if (Math.abs(a.x - c.x) > 1.5) return 0;
    const lo = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
    const hi = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
    return hi > lo ? hi - lo : 0;
  }
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return 0;
  const ux = dx / len;
  const uy = dy / len;
  const off = (p: Point) => (p.x - a.x) * -uy + (p.y - a.y) * ux;
  if (Math.abs(off(c)) > 1.5 || Math.abs(off(d)) > 1.5) return 0;
  const t = (p: Point) => (p.x - a.x) * ux + (p.y - a.y) * uy;
  const lo = Math.max(0, Math.min(t(c), t(d)));
  const hi = Math.min(len, Math.max(t(c), t(d)));
  return Math.max(0, hi - lo);
}

/** Total length of the boundary two polygons share. */
export function sharedLength(pa: readonly Point[], pb: readonly Point[]): number {
  const A = bbox(pa);
  const B = bbox(pb);
  if (A.x0 > B.x1 + 2 || B.x0 > A.x1 + 2 || A.y0 > B.y1 + 2 || B.y0 > A.y1 + 2) return 0;
  let s = 0;
  for (let i = 0; i < pa.length; i++) {
    const a = pa[i]!;
    const b = pa[(i + 1) % pa.length]!;
    for (let j = 0; j < pb.length; j++) {
      s += collinearOverlap(a, b, pb[j]!, pb[(j + 1) % pb.length]!);
    }
  }
  return s;
}

/** The total shared boundary of two polygons and its longest single straight piece (where one
 * door can go), in one pass. */
export function sharedAndLongest(pa: readonly Point[], pb: readonly Point[]): [number, number] {
  const A = bbox(pa);
  const B = bbox(pb);
  if (A.x0 > B.x1 + 2 || B.x0 > A.x1 + 2 || A.y0 > B.y1 + 2 || B.y0 > A.y1 + 2) return [0, 0];
  let s = 0;
  let m = 0;
  for (let i = 0; i < pa.length; i++) {
    const a = pa[i]!;
    const b = pa[(i + 1) % pa.length]!;
    for (let j = 0; j < pb.length; j++) {
      const o = collinearOverlap(a, b, pb[j]!, pb[(j + 1) % pb.length]!);
      s += o;
      if (o > m) m = o;
    }
  }
  return [s, m];
}

export function perimeter(poly: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s;
}

/** Length of the polygon's boundary lying on the ring `ring` (the envelope). */
export function lengthOnRing(poly: readonly Point[], ring: readonly Point[]): number {
  return sharedLength(poly, ring);
}

export function centroid(poly: readonly Point[]): Point {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < 1e-9) {
    const b = bbox(poly);
    return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

export { pointInPolygon };

/**
 * EC-014 (D-EC-1402): the largest axis-aligned rectangle inside a simple polygon, on a 50 mm grid,
 * or null when none is at least `minW` by `minD`. Used where a generator path needs a rectangle
 * (multi-floor stacking) and the buildable area is not one (an L-shaped, splayed or cut plot).
 *
 * Columns run between the polygon's corner x values (and every `stepMm` between them), so inside a
 * column each boundary is one straight piece and the free interval is narrowest at the column's
 * ends. A run of columns gives a rectangle from the deepest top to the shallowest bottom. Ties go to
 * the rectangle nearer the top (the entrance side in the generator's frame). Every candidate is
 * checked with `clipToRect`: the polygon clipped by the rectangle must be the whole rectangle, and
 * with `fits` (the caller's own test, such as outer faces inside an envelope).
 */
export function largestInnerRect(
  poly: readonly Point[],
  minW = 0,
  minD = 0,
  stepMm = 250,
  fits: (r: Rect) => boolean = () => true,
): Rect | null {
  if (poly.length < 3) return null;
  const b = bbox(poly);
  const xs = new Set<number>(poly.map((p) => p.x));
  for (let x = Math.ceil(b.x0 / stepMm) * stepMm; x < b.x1; x += stepMm) xs.add(x);
  const cols = [...xs].sort((a, c) => a - c);
  /** The longest vertical interval inside the polygon at `x` (null when the line misses it). */
  const span = (x: number): [number, number] | null => {
    const ys: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      if (p.x === q.x) continue;
      const lo = Math.min(p.x, q.x);
      const hi = Math.max(p.x, q.x);
      if (x < lo || x >= hi) continue;
      ys.push(p.y + ((x - p.x) / (q.x - p.x)) * (q.y - p.y));
    }
    ys.sort((a, c) => a - c);
    let best: [number, number] | null = null;
    for (let i = 0; i + 1 < ys.length; i += 2) {
      const s: [number, number] = [ys[i]!, ys[i + 1]!];
      if (!best || s[1] - s[0] > best[1] - best[0]) best = s;
    }
    return best;
  };
  // Each column's free interval: the narrowest of its two ends (a hair inside) and its middle.
  const free: ([number, number] | null)[] = [];
  for (let i = 0; i + 1 < cols.length; i++) {
    const a = cols[i]!;
    const c = cols[i + 1]!;
    const parts = [span(a + 0.5), span((a + c) / 2), span(c - 0.5)];
    if (parts.some((s) => s === null)) {
      free.push(null);
      continue;
    }
    const top = Math.max(...parts.map((s) => s![0]));
    const bottom = Math.min(...parts.map((s) => s![1]));
    free.push(bottom > top ? [top, bottom] : null);
  }
  const G = 50;
  let best: Rect | null = null;
  let bestArea = 0;
  for (let i = 0; i < free.length; i++) {
    let top = -Infinity;
    let bottom = Infinity;
    for (let j = i; j < free.length; j++) {
      const f = free[j];
      if (!f) break;
      top = Math.max(top, f[0]);
      bottom = Math.min(bottom, f[1]);
      if (bottom <= top) break;
      const r: Rect = {
        x0: Math.ceil(cols[i]! / G) * G,
        x1: Math.floor(cols[j + 1]! / G) * G,
        y0: Math.ceil(top / G) * G,
        y1: Math.floor(bottom / G) * G,
      };
      if (rectW(r) < minW || rectH(r) < minD || rectW(r) <= 0 || rectH(r) <= 0) continue;
      const area = rectW(r) * rectH(r);
      if (area < bestArea || (area === bestArea && best && r.y0 >= best.y0)) continue;
      if (!rectInside(poly, r) || !fits(r)) continue;
      best = r;
      bestArea = area;
    }
  }
  return best;
}

/**
 * True when the rectangle lies inside the polygon: every corner inside or on the boundary (0.5 mm),
 * no polygon corner strictly inside the rectangle, and the clip keeping all of it (to about 1 mm).
 */
export function rectInside(poly: readonly Point[], r: Rect): boolean {
  const corners = [
    { x: r.x0, y: r.y0 },
    { x: r.x1, y: r.y0 },
    { x: r.x1, y: r.y1 },
    { x: r.x0, y: r.y1 },
  ];
  if (!corners.every((c) => onBoundary(poly, c) || insideRing(poly, c))) return false;
  if (
    poly.some((p) => p.x > r.x0 + 0.5 && p.x < r.x1 - 0.5 && p.y > r.y0 + 0.5 && p.y < r.y1 - 0.5)
  )
    return false;
  const clipped = clipToRect(poly, r);
  if (!clipped.length) return false;
  const area = rectW(r) * rectH(r);
  return Math.abs(polyArea(clipped) - area) <= 2 * (rectW(r) + rectH(r));
}

function insideRing(poly: readonly Point[], p: Point): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}

function onBoundary(poly: readonly Point[], p: Point): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    if (Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y) <= 0.5) return true;
  }
  return false;
}
