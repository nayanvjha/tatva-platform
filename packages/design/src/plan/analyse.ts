import type { PlanOpening, PlanRoom, PlanScene, PlanWall } from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import { levelView, planLevel } from './model';
import {
  convexOverlapArea,
  offsetRing,
  polygonOverlapArea,
  rectAround,
  ringArea,
  ringPerimeter,
} from './offset';
import {
  classifySegments,
  compareIds,
  cornerAngles,
  isConvex,
  polygonMinWidth,
  selfIntersects,
  RIGHT_ANGLE_TOLERANCE_DEG,
  simplifyPolygon,
  VertexIndex,
} from './robust';

/**
 * Plan analysis (D-PS-04): walls are stored, rooms are derived. Walls are split where they cross
 * or touch, dangling ends are dropped, and the closed loops (faces) of the wall graph are traced.
 * Each room is the smallest loop around its anchor. Every wall piece keeps which wall it came from
 * and the two faces on its sides, so doors, reachability and quantities read one structure.
 * Pure and deterministic; runs on every edit (budget: 100 walls well under 16 ms, tested).
 * DS-006: one level at a time (the lowest by default); another level's walls are never seen.
 * DS-013: walls at any angle. Cuts, touches and overlaps come from one distance-based test
 * (`classifySegments`, D-DS-100); corners closer than `SNAP_TOLERANCE_MM` are one vertex
 * (`VertexIndex`, D-DS-101); walls are read in natural id order, so the analysis does not depend
 * on the order of the walls or nodes arrays; a group of walls standing free inside a room is a
 * hole in that room (D-DS-104).
 * DS-014: each room also gets its true floor outline inside the wall faces (`inner_polygon`, the
 * same join rules as `faces.ts`), and `net_area_mm2` is that area less holes, columns and free wall
 * stubs standing in the room (D-DS-113).
 */

/** Points closer than this are one vertex; a node this close to a wall is on it. */
export const SNAP_TOLERANCE_MM = 2;

export interface WallGeom {
  wall: PlanWall;
  a: Point;
  b: Point;
  length_mm: number;
  /** Unit direction from a to b. */
  dir: Point;
}

export interface PlanEdge {
  /** Vertex keys of the piece's two ends. */
  u: string;
  v: string;
  p: Point;
  q: Point;
  wall_id: string;
  /** Distances along the parent wall (from its node a) of this piece's ends, t0 < t1. */
  t0: number;
  t1: number;
  /** Face index on each side, or -1 for the outside. */
  faces: [number, number];
}

export interface PlanFace {
  index: number;
  /** The outer ring. */
  polygon: Point[];
  /** Area inside the outer ring less the holes (D-DS-104). */
  area_mm2: number;
  /** Edge indices around the outer ring. */
  edges: number[];
  /** Outlines of free-standing groups of walls inside this face (a wardrobe box, a shaft), each
   * subtracted from `area_mm2`. Their own loops are faces (rooms) in their own right (D-DS-104). */
  holes: Point[][];
  /** DS-014: the wall of each side of `polygon` (side i runs from corner i to corner i + 1). */
  ring_walls: string[];
  /** DS-014: the wall of each side of each hole, as `ring_walls`. */
  hole_walls: string[][];
}

/** DS-014: the outer loop of a group of walls that is not a hole (centre line), with the wall of
 * each side; the plan footprint is these loops grown by half each wall's thickness. */
export interface PlanOutline {
  polygon: Point[];
  ring_walls: string[];
}

export interface RoomGeom {
  room: PlanRoom;
  face: number | null;
  polygon: Point[] | null;
  area_mm2: number;
  /** DS-014 (D-DS-113): the floor area inside the wall faces, `inner_polygon`'s area less the
   * holes (grown to their walls' outer faces), columns and free wall stubs standing in the room.
   * Exact for closed rooms; when `area_exact` is false (walls thicker than the room is wide) it
   * falls back to PS-1's centre-line area less half of each bounding wall. */
  net_area_mm2: number;
  /** DS-014: the floor outline inside the wall faces (empty for an open room). */
  inner_polygon: Point[];
  /** DS-014: the perimeter of `inner_polygon` (holes' faces not included). */
  inner_perimeter_mm: number;
  /** DS-014: each hole's outline at its walls' outer faces (subtracted from the area). */
  inner_holes: Point[][];
  /** DS-014: area of columns inside the room's floor outline (subtracted). */
  column_area_mm2: number;
  /** DS-014: area of free wall stubs standing in the room (subtracted). */
  stub_area_mm2: number;
  /** DS-015: area of floor openings (voids) on this level over the room's floor (subtracted from
   * `net_area_mm2`, so carpet and built-up areas leave them out). 0 with no voids. */
  void_area_mm2: number;
  /** DS-014: false when the inside outline could not be built (the walls overlap across the room);
   * `net_area_mm2` is then PS-1's approximation. */
  area_exact: boolean;
  /** Centre-line perimeter, including the outlines of holes. */
  perimeter_mm: number;
  /** DS-014: the least caliper width (`polygonMinWidth`) of `inner_polygon` (D-DS-102 measured on
   * the centre line less the thickest wall). Exact for convex rooms at any angle. */
  least_width_mm: number;
  /** False when the room is not convex or has holes: the least width is then the width of the
   * room's convex hull, and narrow parts inside can be narrower (D-DS-102). */
  least_width_exact: boolean;
  /** Four corners, each within 0.5 degrees of square, at any orientation (D-DS-103). */
  rectangle: boolean;
  /** Every corner square (90 or 270 degrees), at any orientation (D-DS-103). */
  orthogonal: boolean;
  /** The face's holes (D-DS-104). */
  holes: Point[][];
}

export interface OpeningGeom {
  opening: PlanOpening;
  wall: WallGeom | null;
  centre: Point | null;
  /** Rooms on the two sides (room ids or null for outside / no room). */
  sides: [string | null, string | null];
  fits: boolean;
}

export interface PlanAnalysis {
  walls: Map<string, WallGeom>;
  edges: PlanEdge[];
  faces: PlanFace[];
  rooms: RoomGeom[];
  openings: OpeningGeom[];
  /** Room id per face index. */
  roomOfFace: Map<number, string>;
  /** Walls lying on top of each other along their length (PL-GEO-02). */
  overlaps: [string, string][];
  /** DS-014: every wall piece, dangling ones included (`edges` is the closed part only). A dangling
   * piece has faces [-1, -1]. */
  pieces: PlanEdge[];
  /** DS-014: the position of each vertex key. */
  vertexPoints: Map<string, Point>;
  /** DS-014: outer loops of the groups of walls that are not holes. */
  outlines: PlanOutline[];
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function signedArea(poly: Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function polygonCentroid(poly: Point[]): Point {
  const A = signedArea(poly);
  if (Math.abs(A) < 1) {
    const n = poly.length || 1;
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const f = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  return { x: cx / (6 * A), y: cy / (6 * A) };
}

/** A point well inside the polygon: the centroid if inside, else the middle of the widest
 * horizontal chord through the polygon's vertical middle. */
export function interiorPoint(poly: Point[]): Point {
  const c = polygonCentroid(poly);
  if (pointInPolygon(c, poly)) return { x: Math.round(c.x), y: Math.round(c.y) };
  const ys = poly.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  for (const f of [0.5, 0.3, 0.7, 0.2, 0.8, 0.1, 0.9]) {
    const y = minY + (maxY - minY) * f;
    const xs: number[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
    }
    xs.sort((p, q) => p - q);
    let best: [number, number] | null = null;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      if (!best || xs[i + 1]! - xs[i]! > best[1] - best[0]) best = [xs[i]!, xs[i + 1]!];
    }
    if (best) return { x: Math.round((best[0] + best[1]) / 2), y: Math.round(y) };
  }
  return { x: Math.round(c.x), y: Math.round(c.y) };
}

export function wallGeoms(plan: PlanScene): Map<string, WallGeom> {
  const nodes = new Map(plan.nodes.map((n) => [n.id, { x: n.x_mm, y: n.y_mm }]));
  const out = new Map<string, WallGeom>();
  for (const wall of plan.walls) {
    const a = nodes.get(wall.a);
    const b = nodes.get(wall.b);
    if (!a || !b) continue;
    const length_mm = dist(a, b);
    if (length_mm < 1) continue;
    out.set(wall.id, {
      wall,
      a,
      b,
      length_mm,
      dir: { x: (b.x - a.x) / length_mm, y: (b.y - a.y) / length_mm },
    });
  }
  return out;
}

/** Distance along the wall of the closest point to p, and how far p is from the wall's line. */
export function projectOnWall(w: WallGeom, p: Point): { t: number; off: number } {
  const d = sub(p, w.a);
  return { t: dot(d, w.dir), off: cross(w.dir, d) };
}

export function pointAt(w: WallGeom, t: number): Point {
  return { x: w.a.x + w.dir.x * t, y: w.a.y + w.dir.y * t };
}

/** A cut distance that is a whole millimetre plus floating-point noise goes back to that whole
 * millimetre, so square plans on whole-millimetre nodes give exactly the numbers they always did. */
function tidy(t: number): number {
  const r = Math.round(t);
  return Math.abs(t - r) < 1e-6 ? r : t;
}

/** Cut distances along a wall, ascending, from 0 to its length. A cut within the tolerance of
 * the cut before it, or of the far end, is dropped: its corner merges with the kept one. */
function cutList(ts: number[], len: number): number[] {
  if (len < SNAP_TOLERANCE_MM) return [];
  const sorted = ts
    .map(tidy)
    .filter((t) => t > 0 && t < len)
    .sort((a, b) => a - b);
  const out = [0];
  for (const t of sorted) {
    if (t - out[out.length - 1]! >= SNAP_TOLERANCE_MM && len - t >= SNAP_TOLERANCE_MM) out.push(t);
  }
  out.push(len);
  return out;
}

/** Whether p is inside the face: inside its outer ring and outside its holes. */
export function pointInFace(p: Point, face: Pick<PlanFace, 'polygon' | 'holes'>): boolean {
  return pointInPolygon(p, face.polygon) && !face.holes.some((h) => pointInPolygon(p, h));
}

/** A rectangle whose sides run along the plan axes (what the PS-1 drag and size labels need). */
export function isAxisRectangle(g: Pick<RoomGeom, 'rectangle' | 'polygon'>): boolean {
  if (!g.rectangle || !g.polygon) return false;
  const c = simplify(g.polygon);
  return c.every((a, i) => {
    const b = c[(i + 1) % c.length]!;
    return Math.abs(a.x - b.x) <= 0.5 || Math.abs(a.y - b.y) <= 0.5;
  });
}

export function analysePlan(scene: PlanScene, levelId?: string | null): PlanAnalysis {
  const plan = levelView(scene, levelId);
  // DS-015: the floor openings on this level (none on every plan before DS-015).
  const levelVoidPolys = scene.voids.length
    ? scene.voids
        .filter((v) => v.level_id === planLevel(scene, levelId).id)
        .map((v) => v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm })))
    : [];
  const walls = wallGeoms(plan);
  // Natural id order, so the array order of walls and nodes never changes the result (D-DS-101).
  const list = [...walls.values()].sort((a, b) => compareIds(a.wall.id, b.wall.id));
  // 1. Cut points along each wall, from one distance-based test per pair (D-DS-100).
  const cuts = new Map<string, number[]>(list.map((w) => [w.wall.id, []]));
  const overlaps: [string, string][] = [];
  // DS-014: where each related pair meets, as spans along each wall (for step 2's split check).
  const related: { a: WallGeom; b: WallGeom; sa: [number, number]; sb: [number, number] }[] = [];
  for (let i = 0; i < list.length; i++) {
    const w1 = list[i]!;
    const c1 = cuts.get(w1.wall.id)!;
    for (let j = i + 1; j < list.length; j++) {
      const w2 = list[j]!;
      const rel = classifySegments(w1.a, w1.b, w2.a, w2.b, SNAP_TOLERANCE_MM);
      if (rel.kind === 'none') continue;
      const c2 = cuts.get(w2.wall.id)!;
      if (rel.kind === 'overlap') {
        overlaps.push([w1.wall.id, w2.wall.id]);
        c1.push(rel.t0, rel.t1);
        c2.push(rel.u0, rel.u1);
        related.push({
          a: w1,
          b: w2,
          sa: [Math.min(rel.t0, rel.t1), Math.max(rel.t0, rel.t1)],
          sb: [Math.min(rel.u0, rel.u1), Math.max(rel.u0, rel.u1)],
        });
      } else {
        c1.push(rel.t);
        c2.push(rel.u);
        related.push({ a: w1, b: w2, sa: [rel.t, rel.t], sb: [rel.u, rel.u] });
      }
    }
  }
  // Free nodes lying on a wall (a T-junction drawn to a node) also cut it.
  for (const n of plan.nodes) {
    const p = { x: n.x_mm, y: n.y_mm };
    for (const w of list) {
      const { t, off } = projectOnWall(w, p);
      if (
        Math.abs(off) <= SNAP_TOLERANCE_MM &&
        t > SNAP_TOLERANCE_MM &&
        t < w.length_mm - SNAP_TOLERANCE_MM
      ) {
        cuts.get(w.wall.id)!.push(t);
      }
    }
  }

  // 2. Pieces between cuts; their ends merge into vertices (D-DS-101); a piece repeating a
  // vertex pair (a doubled wall) is kept once.
  // DS-014 (DS-016 BUG-02, BUG-05): a vertex lying within the tolerance of a piece's inside (one
  // wall's cut that another wall's tolerance merged differently) splits that piece there, so walls
  // on top of each other share their pieces and the graph stays planar.
  const vx = new VertexIndex(SNAP_TOLERANCE_MM);
  const raw: { iu: number; iv: number; w: WallGeom; t0: number; t1: number }[] = [];
  for (const w of list) {
    const ts = cutList(cuts.get(w.wall.id)!, w.length_mm);
    for (let i = 0; i + 1 < ts.length; i++) {
      const t0 = ts[i]!;
      const t1 = ts[i + 1]!;
      const iu = vx.add(t0 === 0 ? w.a : pointAt(w, t0));
      const iv = vx.add(t1 === w.length_mm ? w.b : pointAt(w, t1));
      if (iu !== iv) raw.push({ iu, iv, w, t0, t1 });
    }
  }
  // Candidates: a vertex can lie within the tolerance of a wall it was not cut on only next to
  // where that wall meets another (a touch, crossing or overlap), so each related pair offers the
  // other wall's corners near their meeting span. Each wall's candidates are sorted along it.
  const tol = SNAP_TOLERANCE_MM;
  const ownVerts = new Map<string, { t: number; k: number }[]>();
  for (const r of raw) {
    const own = ownVerts.get(r.w.wall.id) ?? [];
    if (!own.length) ownVerts.set(r.w.wall.id, own);
    own.push({ t: r.t0, k: r.iu }, { t: r.t1, k: r.iv });
  }
  for (const own of ownVerts.values()) own.sort((x, y) => x.t - y.t);
  const cand = new Map<string, Map<number, number>>();
  const offer = (to: WallGeom, from: WallGeom, span: [number, number]) => {
    const own = ownVerts.get(from.wall.id);
    if (!own) return;
    let lo = 0;
    let hi = own.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (own[mid]!.t < span[0] - 2 * tol) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < own.length && own[i]!.t <= span[1] + 2 * tol; i++) {
      const c = own[i]!;
      const { t, off } = projectOnWall(to, vx.points[c.k]!);
      if (Math.abs(off) > tol) continue;
      let m = cand.get(to.wall.id);
      if (!m) {
        m = new Map<number, number>();
        cand.set(to.wall.id, m);
      }
      m.set(c.k, t);
    }
  };
  for (const r of related) {
    offer(r.a, r.b, r.sb);
    offer(r.b, r.a, r.sa);
  }
  const near = new Map<string, { t: number; k: number }[]>();
  for (const [id, m] of cand)
    near.set(
      id,
      [...m].map(([k, t]) => ({ t, k })).sort((x, y) => x.t - y.t),
    );
  const edges: PlanEdge[] = [];
  const ends: [number, number][] = [];
  const neighbours: number[][] = vx.points.map(() => []);
  for (const r of raw) {
    const list2 = near.get(r.w.wall.id) ?? [];
    const splits: { t: number; k: number }[] = [];
    if (list2.length) {
      // Measured along the piece between its merged corners (a corner may sit up to the
      // tolerance off the wall's own end).
      const P = vx.points[r.iu]!;
      const Q = vx.points[r.iv]!;
      const len = dist(P, Q);
      let lo = 0;
      let hi = list2.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list2[mid]!.t < r.t0 - 2 * tol) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < list2.length && list2[i]!.t <= r.t1 + 2 * tol; i++) {
        const c = list2[i]!;
        if (c.k === r.iu || c.k === r.iv) continue;
        const V = vx.points[c.k]!;
        const a2 = len > 0 ? ((V.x - P.x) * (Q.x - P.x) + (V.y - P.y) * (Q.y - P.y)) / len : 0;
        if (a2 <= tol || a2 >= len - tol) continue;
        splits.push({ t: r.t0 + (a2 / len) * (r.t1 - r.t0), k: c.k });
      }
      splits.sort((m, n) => m.t - n.t);
    }
    const chain = [{ t: r.t0, k: r.iu }, ...splits, { t: r.t1, k: r.iv }];
    for (let i = 0; i + 1 < chain.length; i++) {
      const iu = chain[i]!.k;
      const iv = chain[i + 1]!.k;
      if (iu === iv || neighbours[iu]!.includes(iv)) continue;
      neighbours[iu]!.push(iv);
      neighbours[iv]!.push(iu);
      const first = i === 0;
      const last = i + 2 === chain.length;
      const t0 = chain[i]!.t;
      const t1 = chain[i + 1]!.t;
      edges.push({
        u: vx.keys[iu]!,
        v: vx.keys[iv]!,
        p: first ? (r.t0 === 0 ? r.w.a : pointAt(r.w, r.t0)) : vx.points[iu]!,
        q: last ? (r.t1 === r.w.length_mm ? r.w.b : pointAt(r.w, r.t1)) : vx.points[iv]!,
        wall_id: r.w.wall.id,
        t0,
        t1,
        faces: [-1, -1],
      });
      ends.push([iu, iv]);
    }
  }
  const vertices = vx.points;

  // 3. Drop dangling pieces (a vertex with one piece cannot bound a room): what is left is the
  // graph's 2-core, found with a queue so a long chain costs one pass.
  const alive = new Array<boolean>(edges.length).fill(true);
  const degree = new Array<number>(vertices.length).fill(0);
  const incident: number[][] = vertices.map(() => []);
  ends.forEach(([a, b], i) => {
    degree[a]!++;
    degree[b]!++;
    incident[a]!.push(i);
    incident[b]!.push(i);
  });
  const queue: number[] = [];
  degree.forEach((d, v) => {
    if (d === 1) queue.push(v);
  });
  while (queue.length) {
    const v = queue.pop()!;
    for (const i of incident[v]!) {
      if (!alive[i]) continue;
      alive[i] = false;
      for (const x of ends[i]!) {
        degree[x]!--;
        if (degree[x] === 1) queue.push(x);
      }
    }
  }

  // 4. Trace faces. Half-edge h = 2i is u to v, 2i + 1 is v to u. Each vertex keeps its
  // outgoing half-edges in angle order, and each half-edge its place in that ring.
  const from = (h: number) => ends[h >> 1]![h & 1]!;
  const to = (h: number) => ends[h >> 1]![1 - (h & 1)]!;
  const rings: number[][] = vertices.map(() => []);
  const angleOf = new Float64Array(2 * edges.length);
  for (let i = 0; i < edges.length; i++) {
    if (!alive[i]) continue;
    for (const h of [2 * i, 2 * i + 1]) {
      const a = vertices[from(h)]!;
      const b = vertices[to(h)]!;
      angleOf[h] = Math.atan2(b.y - a.y, b.x - a.x);
      rings[from(h)]!.push(h);
    }
  }
  const place = new Int32Array(2 * edges.length);
  for (const ring of rings) {
    // Stable: equal angles keep insertion order, as PS-1's sort did.
    ring.sort((p, q) => angleOf[p]! - angleOf[q]!);
    ring.forEach((h, k) => {
      place[h] = k;
    });
  }
  const faceOfHalf = new Int32Array(2 * edges.length).fill(-1);
  const faces: PlanFace[] = [];
  const rawFaces: { halves: number[]; area: number; poly: Point[] }[] = [];
  // Every half-edge is visited once, so this bound is never reached on a sound graph (section 11).
  const guardMax = Math.max(10_000, 2 * edges.length + 2);
  for (let i = 0; i < edges.length; i++) {
    if (!alive[i]) continue;
    for (const start of [2 * i, 2 * i + 1]) {
      if (faceOfHalf[start] !== -1) continue;
      const halves: number[] = [];
      let h = start;
      let guard = 0;
      while (faceOfHalf[h] === -1 && guard++ < guardMax) {
        faceOfHalf[h] = rawFaces.length;
        halves.push(h);
        const twin = h ^ 1;
        const ring = rings[to(h)]!;
        // Next clockwise from the twin (previous in angle order).
        h = ring[(place[twin]! - 1 + ring.length) % ring.length]!;
      }
      const poly = halves.map((x) => vertices[from(x)]!);
      rawFaces.push({ halves, area: signedArea(poly), poly });
    }
  }
  // One turn rule gives every bounded face one sign and every outer face the other; the face
  // with the largest area is always an outer face, so it fixes which sign is bounded.
  let biggest = 0;
  for (const f of rawFaces) if (Math.abs(f.area) > Math.abs(biggest)) biggest = f.area;
  const boundedSign = biggest > 0 ? -1 : 1;
  const faceIndex = new Map<number, number>();
  const ringArea: number[] = [];
  rawFaces.forEach((f, i) => {
    if (f.area * boundedSign > 1) {
      faceIndex.set(i, faces.length);
      ringArea.push(Math.abs(f.area));
      faces.push({
        index: faces.length,
        polygon: f.poly,
        area_mm2: Math.abs(f.area),
        edges: [...new Set(f.halves.map((h) => h >> 1))],
        holes: [],
        ring_walls: f.halves.map((h) => edges[h >> 1]!.wall_id),
        hole_walls: [],
      });
    }
  });

  // 4b. Holes (D-DS-104): each connected group of walls has one outer loop. When that loop lies
  // inside a face of another group, the group is a hole of the smallest such face.
  const parent = vertices.map((_, i) => i);
  const root = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  ends.forEach(([a, b], i) => {
    if (!alive[i]) return;
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  });
  const groupOfRaw = rawFaces.map((f) => root(from(f.halves[0]!)));
  const groupOfFace = faces.map(() => -1);
  faceIndex.forEach((fi, ri) => {
    groupOfFace[fi] = groupOfRaw[ri]!;
  });
  const holeHalves = new Map<number, number[]>();
  const outlines: PlanOutline[] = [];
  rawFaces.forEach((f, ri) => {
    if (!(f.area * boundedSign < -1)) return;
    const probe = f.poly[0]!;
    let host = -1;
    for (const face of faces) {
      if (groupOfFace[face.index] === groupOfRaw[ri]) continue;
      if (!pointInPolygon(probe, face.polygon)) continue;
      if (host < 0 || ringArea[face.index]! < ringArea[host]!) host = face.index;
    }
    const walls = f.halves.map((h) => edges[h >> 1]!.wall_id);
    if (host < 0) {
      outlines.push({ polygon: f.poly, ring_walls: walls });
      return;
    }
    const face = faces[host]!;
    face.holes.push(f.poly);
    face.hole_walls.push(walls);
    face.area_mm2 -= Math.abs(f.area);
    faceIndex.set(ri, host);
    holeHalves.set(host, [...(holeHalves.get(host) ?? []), ...f.halves]);
  });

  edges.forEach((e, i) => {
    if (!alive[i]) return;
    const left = faceIndex.get(faceOfHalf[2 * i]!) ?? -1;
    const right = faceIndex.get(faceOfHalf[2 * i + 1]!) ?? -1;
    e.faces = [left, right];
  });
  const liveEdges = edges.filter((_, i) => alive[i]);
  // Re-index faces' edge lists to the live array.
  const remap = new Map<number, number>();
  let k = 0;
  edges.forEach((_, i) => {
    if (alive[i]) remap.set(i, k++);
  });
  for (const f of faces) f.edges = f.edges.map((i) => remap.get(i)!).filter((i) => i !== undefined);
  const holeEdges = new Map<number, number[]>();
  holeHalves.forEach((hs, fi) => {
    holeEdges.set(fi, [...new Set(hs.map((h) => remap.get(h >> 1)!))]);
  });

  // 5. Rooms: the smallest face around each anchor; one room per face (first wins).
  const roomOfFace = new Map<number, string>();
  const thickness = new Map(plan.walls.map((w) => [w.id, w.thickness_mm]));
  // DS-014: columns as drawn rectangles, and free wall stubs (dangling pieces) as rectangles
  // square at both ends; each takes its floor area out of the room it stands in.
  const columns = plan.columns.map((c) =>
    rectAround({ x: c.x_mm, y: c.y_mm }, c.width_mm, c.depth_mm, c.rotation_deg ?? 0),
  );
  const stubs: { rect: Point[]; mid: Point }[] = [];
  edges.forEach((e, i) => {
    if (alive[i]) return;
    const p = vertices[ends[i]![0]]!;
    const q = vertices[ends[i]![1]]!;
    stubs.push({ rect: stubRect(p, q, (thickness.get(e.wall_id) ?? 0) / 2), mid: midpoint(p, q) });
  });
  // DS-014 (DS-016 BUG-03): labels claim faces in natural id order, so when two labels sit in one
  // closed area the lower id wins whatever the order of the rooms array; the output keeps plan
  // order.
  const claimOrder = [...plan.rooms].sort((a, b) => compareIds(a.id, b.id));
  const byRoom = new Map<string, RoomGeom>();
  for (const room of claimOrder) byRoom.set(room.id, roomGeomOf(room));
  const rooms: RoomGeom[] = plan.rooms.map((room) => byRoom.get(room.id)!);
  function roomGeomOf(room: PlanRoom): RoomGeom {
    const p = { x: room.anchor.x_mm, y: room.anchor.y_mm };
    let best: PlanFace | null = null;
    for (const f of faces) {
      if (pointInFace(p, f) && (!best || f.area_mm2 < best.area_mm2)) best = f;
    }
    if (!best || roomOfFace.has(best.index)) {
      return {
        room,
        face: null,
        polygon: null,
        area_mm2: 0,
        net_area_mm2: 0,
        inner_polygon: [],
        inner_perimeter_mm: 0,
        inner_holes: [],
        column_area_mm2: 0,
        stub_area_mm2: 0,
        void_area_mm2: 0,
        area_exact: false,
        perimeter_mm: 0,
        least_width_mm: 0,
        least_width_exact: false,
        rectangle: false,
        orthogonal: false,
        holes: [],
      };
    }
    roomOfFace.set(best.index, room.id);
    let perimeter = 0;
    let halfWalls = 0;
    let maxT = 0;
    for (const ei of best.edges) {
      const e = liveEdges[ei]!;
      const len = dist(e.p, e.q);
      const t = thickness.get(e.wall_id) ?? 0;
      perimeter += len;
      halfWalls += (len * t) / 2;
      maxT = Math.max(maxT, t);
    }
    // A hole's walls take half their thickness out of this room too.
    for (const ei of holeEdges.get(best.index) ?? []) {
      const e = liveEdges[ei]!;
      const len = dist(e.p, e.q);
      perimeter += len;
      halfWalls += (len * (thickness.get(e.wall_id) ?? 0)) / 2;
    }
    const corners = simplify(best.polygon);
    const square = cornerAngles(corners).map((a) => Math.abs(a - 90) <= RIGHT_ANGLE_TOLERANCE_DEG);
    const orthogonal = corners.length >= 4 && square.every(Boolean);
    const inside = insideMeasures(best, thickness, columns, stubs);
    const floorOutline = inside ? inside.inner : best.polygon;
    let voidArea = 0;
    for (const v of levelVoidPolys) voidArea += polygonOverlapArea(floorOutline, v);
    const net = inside ? inside.net : Math.max(0, best.area_mm2 - halfWalls);
    return {
      room,
      face: best.index,
      polygon: best.polygon,
      area_mm2: best.area_mm2,
      net_area_mm2: voidArea > 0 ? Math.max(0, net - voidArea) : net,
      inner_polygon: inside?.inner ?? [],
      inner_perimeter_mm: inside ? ringPerimeter(inside.inner) : 0,
      inner_holes: inside?.holes ?? [],
      column_area_mm2: inside?.columns ?? 0,
      stub_area_mm2: inside?.stubs ?? 0,
      void_area_mm2: voidArea,
      area_exact: inside !== null,
      perimeter_mm: perimeter,
      least_width_mm: inside
        ? polygonMinWidth(inside.inner)
        : Math.max(0, polygonMinWidth(best.polygon) - maxT),
      least_width_exact:
        best.holes.length === 0 && isConvex(inside ? simplify(inside.inner) : corners),
      rectangle: corners.length === 4 && orthogonal,
      orthogonal,
      holes: best.holes,
    };
  }

  // 6. Openings: their wall piece and the rooms either side.
  const openings: OpeningGeom[] = plan.openings.map((opening) => {
    const w = walls.get(opening.wall_id) ?? null;
    if (!w) return { opening, wall: null, centre: null, sides: [null, null], fits: false };
    const half = opening.width_mm / 2;
    const fits = opening.offset_mm - half >= 0 && opening.offset_mm + half <= w.length_mm;
    const centre = pointAt(w, opening.offset_mm);
    const piece = liveEdges.find(
      (e) => e.wall_id === w.wall.id && e.t0 <= opening.offset_mm && opening.offset_mm <= e.t1,
    );
    const sides: [string | null, string | null] = piece
      ? [roomOfFace.get(piece.faces[0]) ?? null, roomOfFace.get(piece.faces[1]) ?? null]
      : [null, null];
    return { opening, wall: w, centre, sides, fits };
  });

  const vertexPoints = new Map<string, Point>(vx.keys.map((k, i) => [k, vertices[i]!]));
  return {
    walls,
    edges: liveEdges,
    faces,
    rooms,
    openings,
    roomOfFace,
    overlaps,
    pieces: edges,
    vertexPoints,
    outlines,
  };
}

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** A wall piece from p to q as a rectangle `half` either side, square at both ends. */
function stubRect(p: Point, q: Point, half: number): Point[] {
  const l = dist(p, q) || 1;
  const nx = (-(q.y - p.y) / l) * half;
  const ny = ((q.x - p.x) / l) * half;
  return [
    { x: p.x + nx, y: p.y + ny },
    { x: q.x + nx, y: q.y + ny },
    { x: q.x - nx, y: q.y - ny },
    { x: p.x - nx, y: p.y - ny },
  ];
}

/**
 * A room's floor inside its wall faces (DS-014, D-DS-113): the face's centre-line ring offset
 * inwards by half each side's wall (`offsetRing`, the `faces.ts` join rules), less each hole grown
 * outwards to its walls' faces, less the columns and free wall stubs standing in it. Null when the
 * offset outline is not a sound polygon (walls thicker than the room is wide).
 */
function insideMeasures(
  face: PlanFace,
  thickness: Map<string, number>,
  columns: Point[][],
  stubs: { rect: Point[]; mid: Point }[],
): { inner: Point[]; holes: Point[][]; net: number; columns: number; stubs: number } | null {
  const half = (walls: string[]) => walls.map((w) => (thickness.get(w) ?? 0) / 2);
  const sign = ringArea(face.polygon) > 0 ? 1 : -1;
  const inner = offsetRing(face.polygon, half(face.ring_walls), sign > 0 ? 'left' : 'right');
  if (inner.length < 3 || ringArea(inner) * sign <= 0 || selfIntersects(inner)) return null;
  const holes = face.holes.map((h, i) =>
    offsetRing(h, half(face.hole_walls[i] ?? []), ringArea(h) > 0 ? 'right' : 'left'),
  );
  let area = Math.abs(ringArea(inner));
  for (const h of holes) area -= Math.abs(ringArea(h));
  // A column or stub counts where it covers this room's floor: inside the outline, outside holes.
  const covered = (rect: Point[]) => {
    let a = convexOverlapArea(inner, rect);
    for (const h of holes) a -= convexOverlapArea(h, rect);
    return Math.max(0, a);
  };
  let col = 0;
  for (const c of columns) col += covered(c);
  let stub = 0;
  for (const s of stubs) if (pointInFace(s.mid, face)) stub += covered(s.rect);
  return { inner, holes, net: Math.max(0, area - col - stub), columns: col, stubs: stub };
}

/** Drops corners lying within 1 mm of the chord between their neighbours (D-DS-103; PS-1 used
 * an absolute area of 1 mm², which did not scale with the edge length). */
export function simplify(poly: Point[]): Point[] {
  return simplifyPolygon(poly);
}

export function roomGeom(analysis: PlanAnalysis, roomId: string): RoomGeom | undefined {
  return analysis.rooms.find((r) => r.room.id === roomId);
}
