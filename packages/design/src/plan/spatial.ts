import type { PlanNode } from '@tatva/contracts';
import { type Point, pointInPolygon } from '../geometry';
import type { PlanAnalysis, RoomGeom, WallGeom } from './analyse';

/**
 * Spatial index for the plan canvas (DS-027, D-DS-030): a uniform grid of buckets over the
 * nodes, walls and rooms of one analysis, so hover, snapping and hit tests look at the few
 * items near the pointer instead of every item in the plan.
 *
 * Every query returns exactly what a scan of the whole list would return, in the same order
 * (the order of `plan.nodes`, `analysis.walls` and `analysis.rooms`), so code that takes "the
 * first match" or "the nearest, first wins on a tie" gives the same answer with or without the
 * index. Walls at any angle are bucketed by their bounding box (grown by half the thickness and
 * a small slack); the exact distance test stays with the caller. Pure and deterministic.
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PlanSpatialIndex {
  /** The analysis and node list the index was built from (to detect a stale index). */
  readonly analysis: PlanAnalysis;
  readonly nodes: readonly PlanNode[];
  readonly cellMm: number;
  /** The node closest to p and strictly closer than tol (first in list order on a tie). */
  nearestNode(p: Point, tol: number): PlanNode | null;
  /** Walls whose padded box is within tol of p, in `analysis.walls` order (a superset of the
   * walls whose centre line or band is within tol of p). */
  wallsNear(p: Point, tol: number): WallGeom[];
  /** Walls whose centre line touches the rectangle, in `analysis.walls` order. */
  wallsInRect(rect: Rect): WallGeom[];
  /** The first room (in `analysis.rooms` order) whose polygon contains p. */
  roomAt(p: Point): RoomGeom | null;
}

/** Extra room around each wall's box, so floating-point edge cases never drop a candidate. */
const SLACK_MM = 1;
const MAX_CELLS_PER_QUERY = 4_096;

interface Buckets {
  map: Map<number, number[]>;
  boxes: Rect[];
}

/** A unique number per cell (cell indices stay far below 2^20 for coordinates within limits). */
function cellKey(ix: number, iy: number) {
  return ix * 2_097_152 + iy;
}

function bucketise(boxes: Rect[], cell: number): Buckets {
  const map = new Map<number, number[]>();
  boxes.forEach((b, i) => {
    const ix0 = Math.floor(b.x0 / cell);
    const ix1 = Math.floor(b.x1 / cell);
    const iy0 = Math.floor(b.y0 / cell);
    const iy1 = Math.floor(b.y1 / cell);
    for (let ix = ix0; ix <= ix1; ix++)
      for (let iy = iy0; iy <= iy1; iy++) {
        const k = cellKey(ix, iy);
        const list = map.get(k);
        if (list) list.push(i);
        else map.set(k, [i]);
      }
  });
  return { map, boxes };
}

/** Indices (ascending) of the boxes that overlap r. */
function query(b: Buckets, r: Rect, cell: number): number[] {
  const ix0 = Math.floor(r.x0 / cell);
  const ix1 = Math.floor(r.x1 / cell);
  const iy0 = Math.floor(r.y0 / cell);
  const iy1 = Math.floor(r.y1 / cell);
  const overlaps = (i: number) => {
    const x = b.boxes[i]!;
    return x.x0 <= r.x1 && x.x1 >= r.x0 && x.y0 <= r.y1 && x.y1 >= r.y0;
  };
  // A very large query (far zoomed out) is cheaper as a straight scan; same answer.
  if ((ix1 - ix0 + 1) * (iy1 - iy0 + 1) > Math.max(MAX_CELLS_PER_QUERY, b.boxes.length)) {
    const out: number[] = [];
    for (let i = 0; i < b.boxes.length; i++) if (overlaps(i)) out.push(i);
    return out;
  }
  const seen = new Set<number>();
  for (let ix = ix0; ix <= ix1; ix++)
    for (let iy = iy0; iy <= iy1; iy++) {
      const list = b.map.get(cellKey(ix, iy));
      if (list) for (const i of list) seen.add(i);
    }
  const out = [...seen].filter(overlaps);
  out.sort((a, c) => a - c);
  return out;
}

/** Whether the segment a-b touches the rectangle (Liang and Barsky clipping). */
export function segmentTouchesRect(a: Point, b: Point, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: [number, number][] = [
    [-dx, a.x - r.x0],
    [dx, r.x1 - a.x],
    [-dy, a.y - r.y0],
    [dy, r.y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return t0 <= t1;
}

function polygonBox(poly: Point[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of poly) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

// Brute-force references: the behaviour the index must match (tests, and the stale fallback).

export function nearestNodeBrute(nodes: readonly PlanNode[], p: Point, tol: number) {
  let best: PlanNode | null = null;
  let bestD = tol;
  for (const n of nodes) {
    const d = Math.hypot(p.x - n.x_mm, p.y - n.y_mm);
    if (d < bestD) {
      bestD = d;
      best = n;
    }
  }
  return best;
}

export function wallsInRectBrute(analysis: PlanAnalysis, r: Rect): WallGeom[] {
  return [...analysis.walls.values()].filter((w) => segmentTouchesRect(w.a, w.b, r));
}

export function roomAtBrute(analysis: PlanAnalysis, p: Point): RoomGeom | null {
  for (const r of analysis.rooms) if (r.polygon && pointInPolygon(p, r.polygon)) return r;
  return null;
}

/** A cell size near the average spacing of items, kept between 500 mm and 20 m. */
function chooseCell(boxes: Rect[]): number {
  if (!boxes.length) return 2_000;
  const all = boxes.reduce(
    (a, b) => ({
      x0: Math.min(a.x0, b.x0),
      y0: Math.min(a.y0, b.y0),
      x1: Math.max(a.x1, b.x1),
      y1: Math.max(a.y1, b.y1),
    }),
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
  );
  const areaMm2 = Math.max(1, (all.x1 - all.x0) * (all.y1 - all.y0));
  const cell = Math.sqrt(areaMm2 / boxes.length) * 2;
  return Math.min(20_000, Math.max(500, Math.round(cell)));
}

export function buildPlanSpatialIndex(
  nodes: readonly PlanNode[],
  analysis: PlanAnalysis,
  cellMm?: number,
): PlanSpatialIndex {
  const walls = [...analysis.walls.values()];
  const wallBoxes = walls.map((w) => {
    const pad = w.wall.thickness_mm / 2 + SLACK_MM;
    return {
      x0: Math.min(w.a.x, w.b.x) - pad,
      y0: Math.min(w.a.y, w.b.y) - pad,
      x1: Math.max(w.a.x, w.b.x) + pad,
      y1: Math.max(w.a.y, w.b.y) + pad,
    };
  });
  const nodeBoxes = nodes.map((n) => ({ x0: n.x_mm, y0: n.y_mm, x1: n.x_mm, y1: n.y_mm }));
  const rooms = analysis.rooms.filter((r) => r.polygon);
  const roomBoxes = rooms.map((r) => polygonBox(r.polygon!));
  const cell = cellMm ?? chooseCell([...wallBoxes, ...nodeBoxes]);
  const wb = bucketise(wallBoxes, cell);
  const nb = bucketise(nodeBoxes, cell);
  const rb = bucketise(roomBoxes, cell);
  const around = (p: Point, tol: number): Rect => ({
    x0: p.x - tol,
    y0: p.y - tol,
    x1: p.x + tol,
    y1: p.y + tol,
  });

  return {
    analysis,
    nodes,
    cellMm: cell,
    nearestNode(p, tol) {
      if (!(tol > 0)) return null;
      const ids = query(nb, around(p, tol), cell);
      return nearestNodeBrute(
        ids.map((i) => nodes[i]!),
        p,
        tol,
      );
    },
    wallsNear(p, tol) {
      return query(wb, around(p, Math.max(0, tol)), cell).map((i) => walls[i]!);
    },
    wallsInRect(r) {
      const n = {
        x0: Math.min(r.x0, r.x1),
        y0: Math.min(r.y0, r.y1),
        x1: Math.max(r.x0, r.x1),
        y1: Math.max(r.y0, r.y1),
      };
      return query(wb, n, cell)
        .map((i) => walls[i]!)
        .filter((w) => segmentTouchesRect(w.a, w.b, n));
    },
    roomAt(p) {
      for (const i of query(rb, around(p, 0), cell)) {
        const r = rooms[i]!;
        if (pointInPolygon(p, r.polygon!)) return r;
      }
      return null;
    },
  };
}

/** Whether the index was built from this analysis and node list (a stale index must not be used). */
export function isIndexFor(
  index: PlanSpatialIndex | null | undefined,
  nodes: readonly PlanNode[],
  analysis: PlanAnalysis,
): index is PlanSpatialIndex {
  return !!index && index.analysis === analysis && index.nodes === nodes;
}
