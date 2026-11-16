import type { PlanScene } from '@tatva/contracts';
import { type Point, pointInPolygon, type Polygon } from '../geometry';
import type { PlanAnalysis } from './analyse';
import { columnPolygon } from './columns';
import { levelView } from './model';
import { wallSolids } from './outputs';
import { stairGeometry } from './stairs';

/**
 * BF-101 (D-BF-1010 to D-BF-1012, REVIEW): walk collision for "Walk through my home". Pure, in plan
 * millimetres; the 3D view only calls it. The walker is a circle on the floor plan. Every wall
 * piece, column and window pane that blocks a standing person is an obstacle footprint; a step
 * that would make the circle overlap one slides along the blocking edge instead. Door openings are
 * cut from the floor up (`wallSolids`), so a doorway leaves a gap; the wall under a window's sill
 * and its glass stay solid. A stair takes the walker to the other floor from a short zone at its
 * foot (going up) or at its head (going down).
 */

/** D-BF-1010 (an estimate, tunable): the walker's radius, about half a person's shoulder width. */
export const WALK_RADIUS_MM = 250;
/** D-BF-1011: the eye height of the walk view (the existing 1,600 mm walk height). */
export const WALK_EYE_MM = 1_600;
/** D-BF-1011 (an estimate): a threshold you step over. A piece blocks only above this height. */
export const WALK_STEP_HEIGHT_MM = 150;
/** D-BF-1012 (an estimate): how far into the first (or last) flight the switch zone reaches. */
export const STAIR_ZONE_MM = 600;
/** D-BF-1012 (an estimate): how long the walker stands in a stair zone before the floor changes. */
export const STAIR_SWITCH_PAUSE_MS = 400;

/** A gap of 0.5 mm kept from an obstacle on contact, so sliding along its edge stays free. */
const SKIN_MM = 0.5;

/** True when a solid from z0 to z1 (mm above the floor) blocks a standing person. */
export function blocksWalker(z0: number, z1: number): boolean {
  return z0 < WALK_EYE_MM && z1 > WALK_STEP_HEIGHT_MM;
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point, s: number): Point => ({ x: a.x * s, y: a.y * s });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const len = (a: Point) => Math.hypot(a.x, a.y);
const unit = (a: Point): Point => {
  const l = len(a);
  return l > 0 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
};

/** The stair's first and last flight split at the switch zone (four corners each, walk order). */
interface StairParts {
  /** Obstacle pieces: every flight and landing, the first (from level) or last (to level) flight
   * trimmed by the zone. */
  from: Point[][];
  to: Point[][];
  whole: Point[][];
  /** The zone on the lower level (the first `STAIR_ZONE_MM` of the first flight). */
  bottom: Point[];
  /** The zone on the upper level (the last `STAIR_ZONE_MM` of the last flight). */
  top: Point[];
  foot: Point;
  head: Point;
  /** The walking direction of the first and last flight. */
  upFirst: Point;
  upLast: Point;
}

/** A flight polygon is `[P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)]` with u along the walk. */
function splitFlight(f: Point[], fromStart: boolean): { zone: Point[]; rest: Point[] | null } {
  const [p0, p1, p2, p3] = f as [Point, Point, Point, Point];
  const L = len(sub(p1, p0));
  const s = L > 0 ? Math.min(1, STAIR_ZONE_MM / L) : 1;
  if (fromStart) {
    const a = add(p0, mul(sub(p1, p0), s));
    const b = add(p3, mul(sub(p2, p3), s));
    return { zone: [p0, a, b, p3], rest: s < 1 ? [a, p1, p2, b] : null };
  }
  const a = add(p1, mul(sub(p0, p1), s));
  const b = add(p2, mul(sub(p3, p2), s));
  return { zone: [a, p1, p2, b], rest: s < 1 ? [p0, a, b, p3] : null };
}

function stairParts(doc: PlanScene, stair: PlanScene['stairs'][number]): StairParts {
  const g = stairGeometry(stair, doc.levels);
  const flights = g.flights.map((f) => f.polygon);
  const first = flights[0]!;
  const last = flights[flights.length - 1]!;
  const bottom = splitFlight(first, true);
  const top = splitFlight(last, false);
  const keep = (list: (Point[] | null)[]) => list.filter((p): p is Point[] => !!p);
  const from = keep([bottom.rest, ...flights.slice(1), ...g.landings]);
  const to = keep([...flights.slice(0, -1), top.rest, ...g.landings]);
  return {
    from,
    to,
    whole: [...flights, ...g.landings],
    bottom: bottom.zone,
    top: top.zone,
    foot: g.foot,
    head: g.head,
    upFirst: unit(sub(first[1]!, first[0]!)),
    upLast: unit(sub(last[1]!, last[0]!)),
  };
}

const hasLevel = (doc: PlanScene, id: string) => doc.levels.some((l) => l.id === id);

/**
 * The footprints that block a standing person on one floor (D-BF-1011): every wall piece, sill
 * and window pane from `wallSolids` whose bottom is below the eye height (1,600 mm) and whose top
 * is above a step (150 mm), and every column. With `doc` and `levelId`, the stairs touching that
 * floor block too, except their switch zone; a stair whose other level is missing blocks whole.
 */
export function walkObstacles(
  plan: PlanScene,
  an: PlanAnalysis,
  opts: { doc?: PlanScene; levelId?: string } = {},
): Polygon[] {
  const out: Polygon[] = [];
  for (const s of wallSolids(plan, an)) if (blocksWalker(s.z0, s.z1)) out.push(s.polygon);
  for (const c of levelView(plan).columns) out.push(columnPolygon(c));
  const { doc, levelId } = opts;
  if (doc && levelId)
    for (const st of doc.stairs) {
      const from = st.from_level_id === levelId;
      const to = st.to_level_id === levelId;
      if (!from && !to) continue;
      const parts = stairParts(doc, st);
      const both =
        hasLevel(doc, st.from_level_id) && hasLevel(doc, st.to_level_id) && st.kind !== 'spiral';
      out.push(...(both ? (from ? parts.from : parts.to) : parts.whole));
    }
  return out;
}

/** Where a stair takes the walker: the other floor, the point to stand on there and the way to
 * face (a unit vector in plan millimetres). */
export interface StairSwitch {
  to_level_id: string;
  stair_id: string;
  at: Point;
  facing: Point;
}

/**
 * D-BF-1012: when the walker's centre is on the switch zone of a stair on this floor (the first
 * 600 mm of the first flight of a stair going up from it, or the last 600 mm of the last flight of
 * a stair coming up to it), the other floor, with where to stand there: the head of the stair
 * (300 mm past the last riser) going up, the foot (300 mm before the first riser) going down,
 * facing away from the stair. Null elsewhere, and for a stair whose other level is missing.
 */
export function stairAt(doc: PlanScene, levelId: string, point: Point): StairSwitch | null {
  for (const st of doc.stairs) {
    if (st.kind === 'spiral') continue;
    if (!hasLevel(doc, st.from_level_id) || !hasLevel(doc, st.to_level_id)) continue;
    if (st.from_level_id === levelId) {
      const p = stairParts(doc, st);
      if (pointInPolygon(point, p.bottom))
        return { to_level_id: st.to_level_id, stair_id: st.id, at: p.head, facing: p.upLast };
    } else if (st.to_level_id === levelId) {
      const p = stairParts(doc, st);
      if (pointInPolygon(point, p.top))
        return {
          to_level_id: st.from_level_id,
          stair_id: st.id,
          at: p.foot,
          facing: mul(p.upFirst, -1),
        };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Collision.

interface Prepared {
  boxes: Float64Array;
}

const prepared = new WeakMap<readonly Polygon[], Prepared>();

function prepare(obstacles: readonly Polygon[]): Prepared {
  let p = prepared.get(obstacles);
  if (p) return p;
  const boxes = new Float64Array(obstacles.length * 4);
  obstacles.forEach((poly, i) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const q of poly) {
      if (q.x < x0) x0 = q.x;
      if (q.y < y0) y0 = q.y;
      if (q.x > x1) x1 = q.x;
      if (q.y > y1) y1 = q.y;
    }
    boxes.set([x0, y0, x1, y1], i * 4);
  });
  p = { boxes };
  prepared.set(obstacles, p);
  return p;
}

/** The nearest point on the polygon's boundary to p, and its distance. */
function nearestOnBoundary(p: Point, poly: Polygon): { at: Point; d: number } {
  let best: Point = poly[0]!;
  let bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    const q = { x: a.x + t * dx, y: a.y + t * dy };
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return { at: best, d: bd };
}

/** The deepest obstacle a circle at p of radius r overlaps: the way out (a unit vector from the
 * obstacle towards the walker) and how deep. Null when the circle is free. */
function deepest(
  obstacles: readonly Polygon[],
  prep: Prepared,
  p: Point,
  r: number,
): { normal: Point; depth: number } | null {
  let out: { normal: Point; depth: number } | null = null;
  const b = prep.boxes;
  for (let i = 0; i < obstacles.length; i++) {
    const o = i * 4;
    if (p.x + r <= b[o]! || p.x - r >= b[o + 2]! || p.y + r <= b[o + 1]! || p.y - r >= b[o + 3]!)
      continue;
    const poly = obstacles[i]!;
    const inside = pointInPolygon(p, poly);
    const near = nearestOnBoundary(p, poly);
    if (!inside && near.d >= r) continue;
    const depth = inside ? r + near.d : r - near.d;
    if (out && out.depth >= depth) continue;
    const away = inside ? sub(near.at, p) : sub(p, near.at);
    out = { normal: near.d > 1e-9 ? unit(away) : { x: 0, y: 0 }, depth };
  }
  return out;
}

/** True when a circle of radius r at p overlaps any obstacle. */
export function walkerOverlaps(obstacles: readonly Polygon[], p: Point, radius: number): boolean {
  return deepest(obstacles, prepare(obstacles), p, radius) !== null;
}

/** One short move (at most half the radius) with sliding: at most three tries. */
function slideStep(obstacles: readonly Polygon[], prep: Prepared, pos: Point, d: Point, r: number) {
  let p = pos;
  let move = d;
  for (let i = 0; i < 3; i++) {
    const target = add(p, move);
    if (!deepest(obstacles, prep, target, r)) return target;
    // Move up to the contact (keeping a 0.5 mm gap), then drop the part of the move into the edge.
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 10; k++) {
      const mid = (lo + hi) / 2;
      if (deepest(obstacles, prep, add(p, mul(move, mid)), r + SKIN_MM)) hi = mid;
      else lo = mid;
    }
    const contact = add(p, mul(move, lo));
    const hit = deepest(obstacles, prep, add(p, mul(move, hi)), r + SKIN_MM);
    if (!deepest(obstacles, prep, contact, r)) p = contact;
    let rest = mul(move, 1 - lo);
    if (hit) {
      const dn = dot(rest, hit.normal);
      if (dn < 0) rest = sub(rest, mul(hit.normal, dn));
    }
    move = rest;
    if (len(move) < 1e-3) return p;
  }
  return p;
}

/**
 * Moves the walker from `from` towards `to` (plan mm). When the circle of `radius` would overlap
 * an obstacle it slides along the blocking edge (the part of the move into the edge is removed,
 * at most three tries per short step). The move is taken in steps of at most half the radius, so
 * it never jumps a thin wall. It never returns a point whose circle overlaps an obstacle when
 * `from` is free; when `from` overlaps it returns `to` if that is free, else `from`. Any error
 * returns `from` (the walker does not move, never through a wall).
 */
export function resolveWalkStep(
  obstacles: readonly Polygon[],
  from: Point,
  to: Point,
  radius: number = WALK_RADIUS_MM,
): Point {
  try {
    if (!obstacles.length) return to;
    const prep = prepare(obstacles);
    if (deepest(obstacles, prep, from, radius))
      return deepest(obstacles, prep, to, radius) ? from : to;
    const total = sub(to, from);
    const n = Math.max(1, Math.ceil(len(total) / (radius / 2)));
    const d = mul(total, 1 / n);
    let p = from;
    for (let i = 0; i < n; i++) p = slideStep(obstacles, prep, p, d, radius);
    return deepest(obstacles, prep, p, radius) ? from : p;
  } catch {
    return from;
  }
}

/**
 * A free place to start walking (section 7 item 6): `preferred` when its circle is free; else,
 * when `from` (the main door's centre) is free, as far as the walker gets from there towards
 * `preferred`; else the nearest free point found on rings 100 mm apart out to 3 m; else
 * `preferred` unchanged.
 */
export function freeWalkStart(
  obstacles: readonly Polygon[],
  preferred: Point,
  from: Point | null = null,
  radius: number = WALK_RADIUS_MM,
): Point {
  if (!walkerOverlaps(obstacles, preferred, radius)) return preferred;
  if (from && !walkerOverlaps(obstacles, from, radius))
    return resolveWalkStep(obstacles, from, preferred, radius);
  for (let ring = 100; ring <= 3_000; ring += 100)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      const q = { x: preferred.x + ring * Math.cos(a), y: preferred.y + ring * Math.sin(a) };
      if (!walkerOverlaps(obstacles, q, radius)) return q;
    }
  return preferred;
}
