import type { PlanNode, PlanRoom, PlanScene, PlanWall, RoomType } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { createBlankPlan, DEFAULT_LEVEL_ID, INTERIOR_WALL_MM, provenance } from '../model';

/**
 * Angled and awkward test plans (DS-013). Each is built straight from wall end points (no
 * command, so no snapping): exactly the geometry named, for the tracer to get right. Test data
 * only. Coordinates are whole millimetres (the contract's rule) except where a case needs a
 * sub-millimetre gap, which says so.
 */

export type Seg = readonly [number, number, number, number];
export interface RoomPin {
  name: string;
  at: readonly [number, number];
  type?: RoomType;
}

/** A plan from wall segments and room anchors. Nodes are shared where ends are equal. */
export function planFrom(
  segs: readonly Seg[],
  rooms: readonly RoomPin[] = [],
  name = 'Test',
): PlanScene {
  const plan = createBlankPlan(name);
  const nodes: PlanNode[] = [];
  const byKey = new Map<string, string>();
  const node = (x: number, y: number) => {
    const k = `${x},${y}`;
    let id = byKey.get(k);
    if (!id) {
      id = `n${nodes.length + 1}`;
      byKey.set(k, id);
      nodes.push({ id, level_id: DEFAULT_LEVEL_ID, x_mm: x, y_mm: y });
    }
    return id;
  };
  const walls: PlanWall[] = segs.map(([ax, ay, bx, by], i) => ({
    id: `w${i + 1}`,
    a: node(ax, ay),
    b: node(bx, by),
    thickness_mm: INTERIOR_WALL_MM,
    kind: 'interior',
    length: provenance('user', Math.hypot(bx - ax, by - ay)),
  }));
  const roomList: PlanRoom[] = rooms.map((r, i) => ({
    id: `room${i + 1}`,
    level_id: DEFAULT_LEVEL_ID,
    name: r.name,
    type: r.type ?? 'other',
    anchor: { x_mm: r.at[0], y_mm: r.at[1] },
    finishes: null,
  }));
  return { ...plan, nodes, walls, rooms: roomList };
}

/** Closed loop of walls through the points, in order. */
export function loop(points: readonly (readonly [number, number])[]): Seg[] {
  return points.map((p, i) => {
    const q = points[(i + 1) % points.length]!;
    return [p[0], p[1], q[0], q[1]] as const;
  });
}

/** A point at `len` and `deg` (anticlockwise on screen from +x) from `from`, in whole mm. */
export function polar(from: readonly [number, number], len: number, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180;
  return [Math.round(from[0] + Math.cos(r) * len), Math.round(from[1] - Math.sin(r) * len)];
}

/** The shoelace area of whole-millimetre corners (the exact answer the tracer must give). */
export function shoelace(points: readonly (readonly [number, number])[]): number {
  let s = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!;
    s += p[0] * q[1] - q[0] * p[1];
  });
  return Math.abs(s) / 2;
}

export function centre(points: readonly (readonly [number, number])[]): [number, number] {
  const n = points.length;
  return [
    Math.round(points.reduce((s, p) => s + p[0], 0) / n),
    Math.round(points.reduce((s, p) => s + p[1], 0) / n),
  ];
}

/** A rectangle w by h turned by `deg` about its first corner. */
export function rotatedRect(
  at: readonly [number, number],
  w: number,
  h: number,
  deg: number,
): [number, number][] {
  const a: [number, number] = [at[0], at[1]];
  const b = polar(a, w, deg);
  const d = polar(a, h, deg - 90);
  const c: [number, number] = [b[0] + d[0] - a[0], b[1] + d[1] - a[1]];
  return [a, b, c, d];
}

/**
 * 100 walls, 40 of them angled: a 5 by 5 grid of 3 m cells (60 square walls), a diagonal in
 * every cell (25) and the other diagonal in 15 of them, so those cells are crossed in an X.
 * Every triangle gets a room (80). For the DS-013 timing (sub-task 16).
 */
export function angledHundredPlan(): PlanScene {
  const C = 3_000;
  const segs: Seg[] = [];
  for (let r = 0; r <= 5; r++)
    for (let c = 0; c < 5; c++) segs.push([c * C, r * C, (c + 1) * C, r * C]);
  for (let c = 0; c <= 5; c++)
    for (let r = 0; r < 5; r++) segs.push([c * C, r * C, c * C, (r + 1) * C]);
  const rooms: RoomPin[] = [];
  let k = 0;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const [x, y] = [c * C, r * C];
      segs.push([x, y, x + C, y + C]);
      const cross = k++ < 15;
      if (cross) segs.push([x + C, y, x, y + C]);
      const pins: [number, number][] = cross
        ? [
            [x + C / 2, y + C / 5],
            [x + C - C / 5, y + C / 2],
            [x + C / 2, y + C - C / 5],
            [x + C / 5, y + C / 2],
          ]
        : [
            [x + (2 * C) / 3, y + C / 4],
            [x + C / 4, y + (2 * C) / 3],
          ];
      for (const p of pins) rooms.push({ name: `Room ${rooms.length + 1}`, at: p });
    }
  }
  return planFrom(segs, rooms, 'Test plan, 100 walls, angled');
}

/**
 * The worst case for the tracer at the per-level wall limit (section 11): `n` walls, every one
 * crossing every other. Each wall is a 200 m line tangent to a 10 m circle, at angles spread over
 * 162 degrees, so no two are parallel and the crossings are spread out (few merge).
 */
export function allCrossingPlan(n: number): PlanScene {
  const R = 10_000;
  const H = 100_000;
  const segs: Seg[] = [];
  for (let i = 0; i < n; i++) {
    const a = (0.9 * Math.PI * i) / n;
    const [cx, cy] = [Math.cos(a) * R, Math.sin(a) * R];
    const [dx, dy] = [-Math.sin(a) * H, Math.cos(a) * H];
    segs.push([Math.round(cx + dx), Math.round(cy + dy), Math.round(cx - dx), Math.round(cy - dy)]);
  }
  return planFrom(segs, [], `Test plan, ${n} crossing walls`);
}

export const pt = (p: readonly [number, number]): Point => ({ x: p[0], y: p[1] });
