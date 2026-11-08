import type { PlanScene, WallKind } from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import { analysePlan, type PlanAnalysis, pointAt, type WallGeom } from './analyse';
import {
  clipHalfPlane,
  dedupe,
  leftNormal,
  MITRE_LIMIT_FACTOR,
  PARALLEL_FACE_DEG,
  ringArea,
  unit,
} from './offset';
import { isConvex, lineIntersection, selfIntersects } from './robust';

/**
 * Wall faces (DS-014 sub-tasks 1 to 4, D-DS-110). Every wall piece of the analysis (dangling
 * pieces included) becomes a solid polygon whose two long sides are the wall's faces, half its
 * thickness either side of the centre line. Where pieces meet at a vertex they are sorted by angle
 * and each pair of neighbours is closed by the intersection of their facing face lines:
 *
 * - a free end is a square cap at the node (no half-thickness extension, unlike PS-1);
 * - two pieces in a straight line end square at the vertex, which gives a square step when their
 *   thicknesses differ;
 * - three pieces with two in a straight line make a T: the through wall stays whole and the stem
 *   stops at the through wall's face;
 * - any other vertex (an L, a cross, a star) is a fan round the vertex: each sector between two
 *   neighbours is closed by its own face-line intersection, with different thicknesses meeting at
 *   that intersection, never an average;
 * - on the outside of a corner, a mitre point further from the vertex than three times the thicker
 *   wall's thickness (`MITRE_LIMIT_FACTOR`, a Tatva ASSUMPTION) is replaced by a bevel.
 *
 * A piece whose join cannot be resolved (two pieces leaving a vertex in the same direction, or a
 * polygon that would cross itself) falls back to PS-1's square-ended band for that piece only and
 * is reported as `unresolved` (finding PL-GEO-06). Openings then cut each polygon square to the
 * wall. The result is cached per analysis, so checks, drawing and 3D share one build.
 */

export interface WallFace {
  wall_id: string;
  kind: WallKind;
  /** Index into `analysis.pieces`. */
  piece: number;
  /** Distances along the parent wall (from its node a) of the piece's ends. */
  t0: number;
  t1: number;
  /** The whole piece with its joins resolved, before openings are cut. */
  polygon: Point[];
  /** The face lines left and right of the wall's a to b direction (maths axes). */
  left: [Point, Point];
  right: [Point, Point];
  /** True when the joins could not be resolved and PS-1's square-ended band is used. */
  fallback: boolean;
  /** The solid parts left after the openings are cut out, square to the wall. */
  solids: Point[][];
  /** The parts under each opening span on this piece, with the opening id. */
  gaps: { opening_id: string; polygon: Point[]; t0: number; t1: number }[];
}

export interface WallFaceSet {
  faces: WallFace[];
  /** Corners that could not be drawn cleanly (PL-GEO-06). */
  unresolved: { wall_ids: string[] }[];
}

interface End {
  piece: number;
  atU: boolean;
  d: Point;
  h: number;
  angle: number;
}

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const COS_STRAIGHT = Math.cos((PARALLEL_FACE_DEG * Math.PI) / 180);
const TOL_RAD = (PARALLEL_FACE_DEG * Math.PI) / 180;
const TWO_PI = 2 * Math.PI;

type Sector =
  | { kind: 'shared'; x: Point }
  | { kind: 'step'; a: Point; b: Point }
  | { kind: 'bevel'; a: Point; b: Point };

/** The sector from end i anticlockwise to end j round P. Null when it cannot be closed. */
function sector(P: Point, i: End, j: End): Sector | null {
  let theta = j.angle - i.angle;
  while (theta <= 0) theta += TWO_PI;
  while (theta > TWO_PI) theta -= TWO_PI;
  if (theta < TOL_RAD || theta > TWO_PI - TOL_RAD) return null;
  const a = add(P, mul(leftNormal(i.d), i.h));
  const b = sub(P, mul(leftNormal(j.d), j.h));
  if (Math.abs(theta - Math.PI) < TOL_RAD) {
    return dist(a, b) < 1e-6 ? { kind: 'shared', x: a } : { kind: 'step', a, b };
  }
  const x = lineIntersection(a, i.d, b, j.d, PARALLEL_FACE_DEG);
  if (!x) return null;
  if (theta > Math.PI && dist(x, P) > MITRE_LIMIT_FACTOR * 2 * Math.max(i.h, j.h)) {
    return { kind: 'bevel', a, b };
  }
  return { kind: 'shared', x };
}

/** Caps (points from the end's right face to its left face) for every end at one vertex, or
 * null when the vertex cannot be resolved. */
function capsAt(P: Point, ends: End[]): Point[][] | null {
  const n = ends.length;
  const square = (e: End) => {
    const l = mul(leftNormal(e.d), e.h);
    return [sub(P, l), add(P, l)];
  };
  if (n === 1) return [square(ends[0]!)];
  const order = ends.map((_, i) => i).sort((p, q) => ends[p]!.angle - ends[q]!.angle);
  const sorted = order.map((i) => ends[i]!);
  const caps: Point[][] = Array.from({ length: n }, () => []);
  const straight = (a: End, b: End) => dot(a.d, b.d) < -COS_STRAIGHT;
  if (n === 2 && straight(sorted[0]!, sorted[1]!)) {
    caps[order[0]!] = square(sorted[0]!);
    caps[order[1]!] = square(sorted[1]!);
    return caps;
  }
  if (n === 3) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++) if (straight(sorted[i]!, sorted[j]!)) pairs.push([i, j]);
    if (pairs.length === 1) {
      // A T: the through pieces end square, the stem stops at the through wall's faces.
      const [ia, ib] = pairs[0]!;
      const s = 3 - ia - ib;
      const prev = sorted[(s + 2) % 3]!;
      const next = sorted[(s + 1) % 3]!;
      const stem = sorted[s]!;
      const qPrev = add(P, mul(leftNormal(prev.d), prev.h));
      const qNext = sub(P, mul(leftNormal(next.d), next.h));
      const x1 = lineIntersection(qPrev, prev.d, sub(P, mul(leftNormal(stem.d), stem.h)), stem.d);
      const x2 = lineIntersection(add(P, mul(leftNormal(stem.d), stem.h)), stem.d, qNext, next.d);
      if (!x1 || !x2) return null;
      caps[order[ia]!] = square(sorted[ia]!);
      caps[order[ib]!] = square(sorted[ib]!);
      caps[order[s]!] = [x1, qPrev, qNext, x2];
      return caps;
    }
  }
  // A fan: each sector closed by its own face-line intersection.
  const sectors: Sector[] = [];
  for (let i = 0; i < n; i++) {
    const sct = sector(P, sorted[i]!, sorted[(i + 1) % n]!);
    if (!sct) return null;
    sectors.push(sct);
  }
  for (let i = 0; i < n; i++) {
    const before = sectors[(i - 1 + n) % n]!;
    const after = sectors[i]!;
    const right =
      before.kind === 'shared' ? [before.x] : before.kind === 'step' ? [before.b] : [before.b];
    // A bevel's triangle belongs to the piece before it in angle order.
    const left =
      after.kind === 'shared' ? [after.x] : after.kind === 'step' ? [after.a] : [after.b, after.a];
    caps[order[i]!] = [...right, P, ...left];
  }
  return caps;
}

/** PS-1's band for one piece: a rectangle stretched by half the thickness at the wall's own ends. */
function squareBand(g: WallGeom, t0: number, t1: number, h: number): Point[] {
  const a = t0 <= 0 ? -h : t0;
  const b = t1 >= g.length_mm ? g.length_mm + h : t1;
  const p = pointAt(g, a);
  const q = pointAt(g, b);
  const l = mul(leftNormal(g.dir), h);
  return [sub(p, l), sub(q, l), add(q, l), add(p, l)];
}

const cache = new WeakMap<PlanAnalysis, WallFaceSet>();

/** Wall face polygons for one level (the lowest by default); `analysis` must be that level's. */
export function wallFaces(
  scene: PlanScene,
  analysis?: PlanAnalysis,
  levelId?: string | null,
): WallFaceSet {
  const an = analysis ?? analysePlan(scene, levelId);
  const hit = cache.get(an);
  if (hit) return hit;
  const built = buildFaces(an);
  cache.set(an, built);
  return built;
}

function buildFaces(an: PlanAnalysis): WallFaceSet {
  const pieces = an.pieces;
  const at = new Map<string, End[]>();
  const geo = pieces.map((e, i) => {
    const g = an.walls.get(e.wall_id)!;
    const u = an.vertexPoints.get(e.u) ?? e.p;
    const v = an.vertexPoints.get(e.v) ?? e.q;
    const h = g.wall.thickness_mm / 2;
    const d = unit(sub(v, u));
    const push = (key: string, end: End) => {
      const list = at.get(key);
      if (list) list.push(end);
      else at.set(key, [end]);
    };
    push(e.u, { piece: i, atU: true, d, h, angle: Math.atan2(d.y, d.x) });
    const back = mul(d, -1);
    push(e.v, { piece: i, atU: false, d: back, h, angle: Math.atan2(back.y, back.x) });
    return { g, u, v, h, d };
  });
  const capU: (Point[] | null)[] = pieces.map(() => null);
  const capV: (Point[] | null)[] = pieces.map(() => null);
  const failedAt = new Map<number, Set<number>>();
  let corner = 0;
  for (const [key, ends] of at) {
    const P = an.vertexPoints.get(key)!;
    const caps = capsAt(P, ends);
    if (!caps) {
      const set = new Set(ends.map((e) => e.piece));
      failedAt.set(corner++, set);
      continue;
    }
    ends.forEach((e, k) => {
      if (e.atU) capU[e.piece] = caps[k]!;
      else capV[e.piece] = caps[k]!;
    });
  }
  const failed = new Set<number>();
  for (const set of failedAt.values()) for (const p of set) failed.add(p);

  const openingsOf = new Map<string, PlanAnalysis['openings']>();
  for (const o of an.openings) {
    if (!o.wall) continue;
    openingsOf.set(o.opening.wall_id, [...(openingsOf.get(o.opening.wall_id) ?? []), o]);
  }
  const unresolvedPieces = new Set<number>();
  const faces: WallFace[] = pieces.map((e, i) => {
    const { g, u, v, h, d } = geo[i]!;
    const l = mul(leftNormal(d), h);
    let polygon: Point[] | null = null;
    const cu = capU[i];
    const cv = capV[i];
    if (!failed.has(i) && cu && cv) {
      const poly = dedupe([...cu, ...cv]);
      const mid = { x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 };
      if (
        poly.length >= 3 &&
        Math.abs(ringArea(poly)) > 1 &&
        // A convex outline cannot cross itself; only the rest need the full test.
        (isConvex(poly) || !selfIntersects(poly)) &&
        pointInPolygon(mid, poly)
      )
        polygon = poly;
    }
    const fallback = polygon === null;
    if (fallback) unresolvedPieces.add(i);
    const shape = polygon ?? squareBand(g, e.t0, e.t1, h);
    const { solids, gaps } = cutOpenings(openingsOf.get(e.wall_id) ?? [], g, e.t0, e.t1, shape);
    return {
      wall_id: e.wall_id,
      kind: g.wall.kind,
      piece: i,
      t0: e.t0,
      t1: e.t1,
      polygon: shape,
      left: [add(u, l), add(v, l)],
      right: [sub(u, l), sub(v, l)],
      fallback,
      solids,
      gaps,
    };
  });

  // One PL-GEO-06 per unresolved corner (or per piece whose polygon alone was unsound).
  const unresolved: { wall_ids: string[] }[] = [];
  const reported = new Set<number>();
  for (const set of failedAt.values()) {
    const ids = [...new Set([...set].map((p) => pieces[p]!.wall_id))].sort();
    unresolved.push({ wall_ids: ids });
    for (const p of set) reported.add(p);
  }
  for (const p of unresolvedPieces) {
    if (reported.has(p)) continue;
    unresolved.push({ wall_ids: [pieces[p]!.wall_id] });
  }
  return { faces, unresolved };
}

/** Cuts a piece's polygon at each opening span on it, square to the wall. */
function cutOpenings(
  openings: PlanAnalysis['openings'],
  g: WallGeom,
  t0: number,
  t1: number,
  shape: Point[],
): { solids: Point[][]; gaps: WallFace['gaps'] } {
  const spans = openings
    .map((o) => ({
      id: o.opening.id,
      a: Math.max(t0, Math.max(0, o.opening.offset_mm - o.opening.width_mm / 2)),
      b: Math.min(t1, Math.min(g.length_mm, o.opening.offset_mm + o.opening.width_mm / 2)),
    }))
    .filter((s) => s.b - s.a > 0)
    .sort((x, y) => x.a - y.a);
  if (!spans.length) return { solids: [shape], gaps: [] };
  const back = mul(g.dir, -1);
  const slab = (lo: number | null, hi: number | null) => {
    let poly = shape;
    if (lo !== null) poly = clipHalfPlane(poly, pointAt(g, lo), g.dir);
    if (hi !== null && poly.length) poly = clipHalfPlane(poly, pointAt(g, hi), back);
    return poly.length >= 3 && Math.abs(ringArea(poly)) > 1e-6 ? poly : null;
  };
  const solids: Point[][] = [];
  let cur = t0;
  let atStart = true;
  for (const s of spans) {
    if (s.a > cur + 1e-9) {
      const part = slab(atStart ? null : cur, s.a);
      if (part) solids.push(part);
    }
    cur = Math.max(cur, s.b);
    atStart = false;
  }
  if (cur < t1 - 1e-9) {
    const part = slab(atStart ? null : cur, null);
    if (part) solids.push(part);
  }
  const gaps: WallFace['gaps'] = [];
  for (const s of spans) {
    const part = slab(s.a <= t0 + 1e-9 ? null : s.a, s.b >= t1 - 1e-9 ? null : s.b);
    if (part) gaps.push({ opening_id: s.id, polygon: part, t0: s.a, t1: s.b });
  }
  return { solids, gaps };
}
