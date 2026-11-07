import type { PlanOpening, PlanRoom, PlanScene, PlanWall } from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import { levelView } from './model';

/**
 * Plan analysis (D-PS-04): walls are stored, rooms are derived. Walls are split where they cross
 * or touch, dangling ends are dropped, and the closed loops (faces) of the wall graph are traced.
 * Each room is the smallest loop around its anchor. Every wall piece keeps which wall it came from
 * and the two faces on its sides, so doors, reachability and quantities read one structure.
 * Pure and deterministic; runs on every edit (budget: 100 walls well under 16 ms, tested).
 * DS-006: one level at a time (the lowest by default); another level's walls are never seen.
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
  polygon: Point[];
  area_mm2: number;
  /** Edge indices around the face. */
  edges: number[];
}

export interface RoomGeom {
  room: PlanRoom;
  face: number | null;
  polygon: Point[] | null;
  area_mm2: number;
  /** Area inside the wall faces: the centre-line area less half of each bounding wall. Approximate. */
  net_area_mm2: number;
  perimeter_mm: number;
  /** Least of the bounding box sides less one wall thickness. Approximate for non-rectangles. */
  least_width_mm: number;
  rectangle: boolean;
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
}

const key = (p: Point) => `${Math.round(p.x)},${Math.round(p.y)}`;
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

/** Where two walls' centre lines cross, as distances along each, or null. */
function crossing(w1: WallGeom, w2: WallGeom): [number, number] | null {
  const r = sub(w1.b, w1.a);
  const s = sub(w2.b, w2.a);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;
  const qp = sub(w2.a, w1.a);
  const t = cross(qp, s) / den;
  const u = cross(qp, r) / den;
  const e1 = SNAP_TOLERANCE_MM / w1.length_mm;
  const e2 = SNAP_TOLERANCE_MM / w2.length_mm;
  if (t < -e1 || t > 1 + e1 || u < -e2 || u > 1 + e2) return null;
  return [t * w1.length_mm, u * w2.length_mm];
}

export function analysePlan(scene: PlanScene, levelId?: string | null): PlanAnalysis {
  const plan = levelView(scene, levelId);
  const walls = wallGeoms(plan);
  const list = [...walls.values()];
  // 1. Cut points along each wall.
  const cuts = new Map<string, number[]>(list.map((w) => [w.wall.id, [0, w.length_mm]]));
  const overlaps: [string, string][] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const w1 = list[i]!;
      const w2 = list[j]!;
      const x = crossing(w1, w2);
      if (x) {
        cuts.get(w1.wall.id)!.push(Math.max(0, Math.min(w1.length_mm, x[0])));
        cuts.get(w2.wall.id)!.push(Math.max(0, Math.min(w2.length_mm, x[1])));
        continue;
      }
      // Parallel: collinear walls that share more than a point overlap.
      if (Math.abs(cross(w1.dir, w2.dir)) < 1e-6) {
        const pa = projectOnWall(w1, w2.a);
        const pb = projectOnWall(w1, w2.b);
        if (Math.abs(pa.off) <= SNAP_TOLERANCE_MM && Math.abs(pb.off) <= SNAP_TOLERANCE_MM) {
          const lo = Math.max(0, Math.min(pa.t, pb.t));
          const hi = Math.min(w1.length_mm, Math.max(pa.t, pb.t));
          if (hi - lo > SNAP_TOLERANCE_MM) overlaps.push([w1.wall.id, w2.wall.id]);
          for (const t of [pa.t, pb.t]) {
            if (t > 0 && t < w1.length_mm) cuts.get(w1.wall.id)!.push(t);
          }
          for (const p of [w1.a, w1.b]) {
            const t = projectOnWall(w2, p).t;
            if (t > 0 && t < w2.length_mm) cuts.get(w2.wall.id)!.push(t);
          }
        }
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

  // 2. Pieces, deduplicated by their vertex pair.
  const vertices = new Map<string, Point>();
  const edges: PlanEdge[] = [];
  const pairSeen = new Set<string>();
  for (const w of list) {
    const ts = [...new Set(cuts.get(w.wall.id)!.map((t) => Math.round(t)))].sort((a, b) => a - b);
    for (let i = 0; i + 1 < ts.length; i++) {
      const t0 = ts[i]!;
      const t1 = ts[i + 1]!;
      if (t1 - t0 < SNAP_TOLERANCE_MM) continue;
      const p = pointAt(w, t0);
      const q = pointAt(w, t1);
      const u = key(p);
      const v = key(q);
      if (u === v) continue;
      const pair = u < v ? `${u}|${v}` : `${v}|${u}`;
      if (pairSeen.has(pair)) continue;
      pairSeen.add(pair);
      if (!vertices.has(u)) vertices.set(u, p);
      if (!vertices.has(v)) vertices.set(v, q);
      edges.push({ u, v, p, q, wall_id: w.wall.id, t0, t1, faces: [-1, -1] });
    }
  }

  // 3. Drop dangling pieces (a vertex with one piece cannot bound a room).
  const alive = new Array<boolean>(edges.length).fill(true);
  const degree = new Map<string, number>();
  const bump = (k: string, d: number) => degree.set(k, (degree.get(k) ?? 0) + d);
  edges.forEach((e) => {
    bump(e.u, 1);
    bump(e.v, 1);
  });
  let changed = true;
  while (changed) {
    changed = false;
    edges.forEach((e, i) => {
      if (alive[i] && ((degree.get(e.u) ?? 0) < 2 || (degree.get(e.v) ?? 0) < 2)) {
        alive[i] = false;
        bump(e.u, -1);
        bump(e.v, -1);
        changed = true;
      }
    });
  }

  // 4. Trace faces. Half-edge h = 2i is u to v, 2i + 1 is v to u.
  const out = new Map<string, { h: number; angle: number }[]>();
  const from = (h: number) => (h % 2 === 0 ? edges[h >> 1]!.u : edges[h >> 1]!.v);
  const to = (h: number) => (h % 2 === 0 ? edges[h >> 1]!.v : edges[h >> 1]!.u);
  edges.forEach((e, i) => {
    if (!alive[i]) return;
    for (const h of [2 * i, 2 * i + 1]) {
      const a = vertices.get(from(h))!;
      const b = vertices.get(to(h))!;
      const list2 = out.get(from(h)) ?? [];
      list2.push({ h, angle: Math.atan2(b.y - a.y, b.x - a.x) });
      out.set(from(h), list2);
    }
  });
  for (const l of out.values()) l.sort((p, q) => p.angle - q.angle);
  const faceOfHalf = new Map<number, number>();
  const faces: PlanFace[] = [];
  const rawFaces: { halves: number[]; area: number; poly: Point[] }[] = [];
  edges.forEach((_, i) => {
    if (!alive[i]) return;
    for (const start of [2 * i, 2 * i + 1]) {
      if (faceOfHalf.has(start)) continue;
      const halves: number[] = [];
      let h = start;
      let guard = 0;
      while (!faceOfHalf.has(h) && guard++ < 10_000) {
        faceOfHalf.set(h, rawFaces.length);
        halves.push(h);
        const v = to(h);
        const twin = h ^ 1;
        const ring = out.get(v)!;
        const idx = ring.findIndex((r) => r.h === twin);
        // Next clockwise from the twin (previous in angle order).
        h = ring[(idx - 1 + ring.length) % ring.length]!.h;
      }
      const poly = halves.map((x) => vertices.get(from(x))!);
      rawFaces.push({ halves, area: signedArea(poly), poly });
    }
  });
  // One turn rule gives every bounded face one sign and every outer face the other; the face
  // with the largest area is always an outer face, so it fixes which sign is bounded.
  let biggest = 0;
  for (const f of rawFaces) if (Math.abs(f.area) > Math.abs(biggest)) biggest = f.area;
  const boundedSign = biggest > 0 ? -1 : 1;
  const faceIndex = new Map<number, number>();
  rawFaces.forEach((f, i) => {
    if (f.area * boundedSign > 1) {
      faceIndex.set(i, faces.length);
      faces.push({
        index: faces.length,
        polygon: f.poly,
        area_mm2: Math.abs(f.area),
        edges: [...new Set(f.halves.map((h) => h >> 1))],
      });
    }
  });
  edges.forEach((e, i) => {
    if (!alive[i]) return;
    const left = faceIndex.get(faceOfHalf.get(2 * i)!) ?? -1;
    const right = faceIndex.get(faceOfHalf.get(2 * i + 1)!) ?? -1;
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

  // 5. Rooms: the smallest face around each anchor; one room per face (first wins).
  const roomOfFace = new Map<number, string>();
  const thickness = new Map(plan.walls.map((w) => [w.id, w.thickness_mm]));
  const rooms: RoomGeom[] = plan.rooms.map((room) => {
    const p = { x: room.anchor.x_mm, y: room.anchor.y_mm };
    let best: PlanFace | null = null;
    for (const f of faces) {
      if (pointInPolygon(p, f.polygon) && (!best || f.area_mm2 < best.area_mm2)) best = f;
    }
    if (!best || roomOfFace.has(best.index)) {
      return {
        room,
        face: null,
        polygon: null,
        area_mm2: 0,
        net_area_mm2: 0,
        perimeter_mm: 0,
        least_width_mm: 0,
        rectangle: false,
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
    const xs = best.polygon.map((q) => q.x);
    const ys = best.polygon.map((q) => q.y);
    const bw = Math.max(...xs) - Math.min(...xs);
    const bh = Math.max(...ys) - Math.min(...ys);
    const rectangle = simplify(best.polygon).length === 4 && Math.abs(bw * bh - best.area_mm2) < 10;
    return {
      room,
      face: best.index,
      polygon: best.polygon,
      area_mm2: best.area_mm2,
      net_area_mm2: Math.max(0, best.area_mm2 - halfWalls),
      perimeter_mm: perimeter,
      least_width_mm: Math.max(0, Math.min(bw, bh) - maxT),
      rectangle,
    };
  });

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

  return { walls, edges: liveEdges, faces, rooms, openings, roomOfFace, overlaps };
}

/** Drops collinear vertices. */
export function simplify(poly: Point[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i - 1 + poly.length) % poly.length]!;
    const b = poly[i]!;
    const c = poly[(i + 1) % poly.length]!;
    if (Math.abs(cross(sub(b, a), sub(c, b))) > 1) out.push(b);
  }
  return out;
}

export function roomGeom(analysis: PlanAnalysis, roomId: string): RoomGeom | undefined {
  return analysis.rooms.find((r) => r.room.id === roomId);
}
