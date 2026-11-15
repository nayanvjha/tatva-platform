import type { Point } from '../../geometry';
import { porchCellSize } from '../india';
import { EXTERIOR_WALL_MM, INTERIOR_WALL_MM } from '../model';
import type { Rect } from './geom';

/**
 * BF-044: the car porch in generator v2. The porch is a fixed cell at a front corner of the frame
 * (the road side is the top, y = 0), carved out of the floor before the layout search, the same
 * way the stair hall is (DS-021): the rooms are laid out round it, and its road side gets a wide
 * opening. Tried at the left and the right corner.
 */

export type PorchSide = 'left' | 'right';

/** The porch cell at a front corner of a W by D frame (local, entrance at y = 0). */
export function porchRect(W: number, cars: number, side: PorchSide): Rect {
  const { w, h } = porchCellSize(cars, EXTERIOR_WALL_MM, INTERIOR_WALL_MM);
  return side === 'left' ? { x0: 0, x1: w, y0: 0, y1: h } : { x0: W - w, x1: W, y0: 0, y1: h };
}

const key = (p: Point) => `${p.x},${p.y}`;

/**
 * A W by D rectangle less some rectangles (each inside it), as one ring in the frame's turning
 * (top left, top right, bottom right, bottom left), with straight runs merged. Null when what is
 * left is empty, in two pieces, or pinched at a corner. Used when a floor carves both the stair
 * hall and the porch (a single carve keeps `carveHall`).
 */
export function carveRects(W: number, D: number, rects: readonly Rect[]): Point[] | null {
  const xs = [...new Set([0, W, ...rects.flatMap((r) => [r.x0, r.x1])])].sort((a, b) => a - b);
  const ys = [...new Set([0, D, ...rects.flatMap((r) => [r.y0, r.y1])])].sort((a, b) => a - b);
  const inside = (x0: number, y0: number, x1: number, y1: number) =>
    !rects.some((r) => x0 >= r.x0 && x1 <= r.x1 && y0 >= r.y0 && y1 <= r.y1);
  // Directed edges of every kept cell (same turning as the frame), opposite pairs cancelled.
  const edges = new Map<string, [Point, Point]>();
  const push = (a: Point, b: Point) => {
    const back = `${key(b)}>${key(a)}`;
    if (edges.has(back)) edges.delete(back);
    else edges.set(`${key(a)}>${key(b)}`, [a, b]);
  };
  let cells = 0;
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      const [x0, x1, y0, y1] = [xs[i]!, xs[i + 1]!, ys[j]!, ys[j + 1]!];
      if (x1 - x0 < 1 || y1 - y0 < 1 || !inside(x0, y0, x1, y1)) continue;
      cells++;
      push({ x: x0, y: y0 }, { x: x1, y: y0 });
      push({ x: x1, y: y0 }, { x: x1, y: y1 });
      push({ x: x1, y: y1 }, { x: x0, y: y1 });
      push({ x: x0, y: y1 }, { x: x0, y: y0 });
    }
  if (!cells) return null;
  const from = new Map<string, Point>();
  for (const [a, b] of edges.values()) {
    if (from.has(key(a))) return null; // a pinch: two runs leave one corner
    from.set(key(a), b);
  }
  // Start at the top left-most point, walk the single loop.
  const start = [...edges.values()].map(([a]) => a).sort((p, q) => p.y - q.y || p.x - q.x)[0]!;
  const ring: Point[] = [start];
  let at = from.get(key(start))!;
  while (key(at) !== key(start)) {
    ring.push(at);
    if (ring.length > edges.size) return null;
    at = from.get(key(at))!;
  }
  if (ring.length !== edges.size) return null; // more than one loop: two pieces or a hole
  // Merge straight runs.
  const out = ring.filter((p, i) => {
    const a = ring[(i - 1 + ring.length) % ring.length]!;
    const b = ring[(i + 1) % ring.length]!;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
  return out.length >= 4 ? out : null;
}
