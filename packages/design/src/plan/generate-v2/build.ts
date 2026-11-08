import type { PlanScene, PlanWall } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { interiorPoint } from '../analyse';
import { ROOM_TABLE } from '../india';
import {
  createBlankPlan,
  DEFAULT_LEVEL_ID,
  EXTERIOR_WALL_MM,
  INTERIOR_WALL_MM,
  provenance,
} from '../model';
import type { Cell } from './layout';
import { polyArea } from './geom';
import { PASSAGE_ID } from './openings';
import type { Programme } from './programme';

/**
 * Walls from cells (DS-019 sub-task 8), as v1 does with rectangles, generalised to polygons: every
 * cell side is split at every corner lying on it, a piece shared by two rooms becomes one interior
 * wall, a piece on one room only lies on the envelope and becomes an exterior wall, and a piece
 * shared by two cells of the same room (an L-shaped room, a corridor's two runs) is no wall.
 * Pieces on one straight line merge. Exterior lengths are `user` (the person's plot or envelope);
 * interior lengths are `ai_estimate` with confidence 0.5, as v1.
 */

const key = (p: Point) => `${p.x},${p.y}`;

/** Joins corners within 4 mm of each other across all cells, so neighbours agree exactly. */
function mergeCorners(cells: Cell[]): Cell[] {
  const reps: Point[] = [];
  const grid = new Map<string, Point[]>();
  const cellKey = (p: Point) => `${Math.floor(p.x / 8)},${Math.floor(p.y / 8)}`;
  const find = (p: Point): Point => {
    const gx = Math.floor(p.x / 8);
    const gy = Math.floor(p.y / 8);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const r of grid.get(`${gx + dx},${gy + dy}`) ?? [])
          if (Math.abs(r.x - p.x) <= 4 && Math.abs(r.y - p.y) <= 4) return r;
    const r = { x: p.x, y: p.y };
    reps.push(r);
    grid.set(cellKey(r), [...(grid.get(cellKey(r)) ?? []), r]);
    return r;
  };
  return cells.map((c) => {
    const pts: Point[] = [];
    for (const p of c.poly) {
      const r = find(p);
      const last = pts[pts.length - 1];
      if (!last || last.x !== r.x || last.y !== r.y) pts.push(r);
    }
    while (
      pts.length > 1 &&
      pts[0]!.x === pts[pts.length - 1]!.x &&
      pts[0]!.y === pts[pts.length - 1]!.y
    )
      pts.pop();
    return { ...c, poly: pts };
  });
}

interface Piece {
  a: Point;
  b: Point;
  rooms: string[];
}

function onSegment(p: Point, a: Point, b: Point): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return null;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  if (t <= 1e-9 || t >= 1 - 1e-9) return null;
  const off = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / Math.sqrt(l2);
  return off <= 1.5 ? t : null;
}

export interface BuiltWalls {
  nodes: PlanScene['nodes'];
  walls: PlanWall[];
  rooms: PlanScene['rooms'];
  /** False when a piece was claimed by more than two rooms (overlapping cells). */
  ok: boolean;
}

export function wallsFromCells(p: Programme, cellsIn: Cell[]): BuiltWalls {
  const cells = mergeCorners(cellsIn).filter((c) => c.poly.length >= 3 && polyArea(c.poly) > 1);
  const verts: Point[] = [];
  const seenV = new Set<string>();
  for (const c of cells)
    for (const v of c.poly)
      if (!seenV.has(key(v))) {
        seenV.add(key(v));
        verts.push(v);
      }
  const pieces = new Map<string, Piece>();
  for (const c of cells) {
    for (let i = 0; i < c.poly.length; i++) {
      const a = c.poly[i]!;
      const b = c.poly[(i + 1) % c.poly.length]!;
      const minX = Math.min(a.x, b.x) - 2;
      const maxX = Math.max(a.x, b.x) + 2;
      const minY = Math.min(a.y, b.y) - 2;
      const maxY = Math.max(a.y, b.y) + 2;
      const cuts: { t: number; v: Point }[] = [];
      for (const v of verts) {
        if (v.x < minX || v.x > maxX || v.y < minY || v.y > maxY) continue;
        const t = onSegment(v, a, b);
        if (t !== null) cuts.push({ t, v });
      }
      cuts.sort((x, y) => x.t - y.t);
      const chain = [a, ...cuts.map((x) => x.v), b];
      for (let j = 0; j + 1 < chain.length; j++) {
        const u = chain[j]!;
        const w = chain[j + 1]!;
        if (u.x === w.x && u.y === w.y) continue;
        const k = key(u) < key(w) ? `${key(u)}|${key(w)}` : `${key(w)}|${key(u)}`;
        const ex = pieces.get(k);
        if (ex) ex.rooms.push(c.room);
        else
          pieces.set(k, {
            a: key(u) < key(w) ? u : w,
            b: key(u) < key(w) ? w : u,
            rooms: [c.room],
          });
      }
    }
  }
  let ok = true;
  type Seg = { a: Point; b: Point; exterior: boolean };
  const segs: Seg[] = [];
  for (const pc of [...pieces.values()]) {
    if (pc.rooms.length > 2) ok = false;
    if (pc.rooms.length === 2 && pc.rooms[0] === pc.rooms[1]) continue;
    segs.push({ a: pc.a, b: pc.b, exterior: pc.rooms.length === 1 });
  }
  // Merge pieces on one axis line with the same kind; angled pieces stay as they are.
  const lines = new Map<string, Seg[]>();
  const rest: Seg[] = [];
  for (const s of segs) {
    if (s.a.y === s.b.y) {
      const k = `h:${s.a.y}:${s.exterior ? 'e' : 'i'}`;
      lines.set(k, [...(lines.get(k) ?? []), s]);
    } else if (s.a.x === s.b.x) {
      const k = `v:${s.a.x}:${s.exterior ? 'e' : 'i'}`;
      lines.set(k, [...(lines.get(k) ?? []), s]);
    } else rest.push(s);
  }
  const merged: Seg[] = [];
  for (const k of [...lines.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const list = lines.get(k)!;
    const horizontal = k.startsWith('h');
    const at = horizontal ? list[0]!.a.y : list[0]!.a.x;
    const iv = list
      .map((s) =>
        horizontal
          ? ([Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)] as [number, number])
          : ([Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)] as [number, number]),
      )
      .sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    for (const v of iv) {
      const last = out[out.length - 1];
      if (last && v[0] <= last[1]) last[1] = Math.max(last[1], v[1]);
      else out.push([v[0], v[1]]);
    }
    for (const [lo, hi] of out)
      merged.push(
        horizontal
          ? { a: { x: lo, y: at }, b: { x: hi, y: at }, exterior: list[0]!.exterior }
          : { a: { x: at, y: lo }, b: { x: at, y: hi }, exterior: list[0]!.exterior },
      );
  }
  rest.sort((s, t) =>
    key(s.a) < key(t.a) ? -1 : key(s.a) > key(t.a) ? 1 : key(s.b) < key(t.b) ? -1 : 1,
  );
  merged.push(...rest);

  const nodes = new Map<string, PlanScene['nodes'][number]>();
  const nodeAt = (pt: Point) => {
    const k = key(pt);
    let n = nodes.get(k);
    if (!n) {
      n = { id: `n${nodes.size + 1}`, level_id: DEFAULT_LEVEL_ID, x_mm: pt.x, y_mm: pt.y };
      nodes.set(k, n);
    }
    return n.id;
  };
  const walls: PlanWall[] = [];
  for (const s of merged) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len < 1) continue;
    walls.push({
      id: `w${walls.length + 1}`,
      a: nodeAt(s.a),
      b: nodeAt(s.b),
      thickness_mm: s.exterior ? EXTERIOR_WALL_MM : INTERIOR_WALL_MM,
      kind: s.exterior ? 'exterior' : 'interior',
      length: provenance(s.exterior ? 'user' : 'ai_estimate', Math.round(len), {
        confidence: s.exterior ? null : 0.5,
      }),
    });
  }
  // One anchor per room, inside its largest cell.
  const rooms: PlanScene['rooms'] = [];
  const ids = [...p.rooms.map((r) => r.id), PASSAGE_ID];
  for (const id of ids) {
    const list = cells.filter((c) => c.room === id);
    if (!list.length) continue;
    const big = [...list].sort((a, b) => polyArea(b.poly) - polyArea(a.poly))[0]!;
    const at = interiorPoint(big.poly);
    const pr = p.rooms.find((r) => r.id === id);
    rooms.push({
      id,
      level_id: DEFAULT_LEVEL_ID,
      name: pr?.name ?? 'Passage',
      type: pr ? pr.type : ROOM_TABLE.passage.type,
      anchor: { x_mm: at.x, y_mm: at.y },
      finishes: null,
    });
  }
  return { nodes: [...nodes.values()], walls, rooms, ok };
}

export function blankFor(name: string, W: number, D: number): PlanScene {
  return createBlankPlan(name, { width_mm: W, depth_mm: D, source: 'user' });
}
