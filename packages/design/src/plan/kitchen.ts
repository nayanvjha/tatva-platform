import type { PlanFinding, PlanScene } from '@tatva/contracts';
import { pointInPolygon, type Point } from '../geometry';
import { type PlanAnalysis, projectOnWall, type RoomGeom } from './analyse';
import { KITCHEN_FIGURES, sourceLine } from './india';
import { PLUMBER_POINTER } from './wet';

/**
 * Kitchen layouts (DS-052 sub-tasks 5 and 6). For a four-cornered kitchen, which of five layout
 * kinds fit the room against the sourced clearances (counter depth and work aisle from the NKBA
 * guidelines), the counter runs each kind gives along the room's walls (from the engine's own
 * geometry, never invented), and three default work points (sink, hob, fridge) on those runs. The
 * candidates are computed, never stored (D-DS-282): the plan has no kitchen fixtures (DS-035 has
 * not run), so the editor shows them as an overlay only.
 */

export type KitchenLayoutKind = 'parallel' | 'l_shape' | 'u_shape' | 'island' | 'single_wall';

/** Display order (single wall is the fallback, last). */
export const KITCHEN_LAYOUT_KINDS: readonly KitchenLayoutKind[] = [
  'parallel',
  'l_shape',
  'u_shape',
  'island',
  'single_wall',
];

export const KITCHEN_LAYOUT_LABEL: Record<KitchenLayoutKind, string> = {
  parallel: 'Parallel',
  l_shape: 'L-shaped',
  u_shape: 'U-shaped',
  island: 'Island',
  single_wall: 'Single wall',
};

export interface CounterRun {
  /** The wall the counter stands against; null for an island. */
  wall_id: string | null;
  /** Along that wall from its start node (mm); for an island, along the room side it faces. */
  start_mm: number;
  end_mm: number;
  length_mm: number;
  /** The counter's footprint (wall face, then the counter front). */
  poly: Point[];
}

export interface WorkPoint {
  kind: 'sink' | 'hob' | 'fridge';
  /** Centre-front of the work centre (NKBA Guideline 3 measures legs from here). */
  at: Point;
}

export interface WorkTriangle {
  legs_mm: [number, number, number];
  total_mm: number;
  /** Every leg inside 1,200 to 2,700 mm and the total at most 7,900 mm (NKBA Guideline 3). */
  within: boolean;
}

export interface KitchenCandidate {
  kind: KitchenLayoutKind;
  label: string;
  fits: boolean;
  /** Why it does not fit (null when it fits). */
  reason: string | null;
  runs: CounterRun[];
  /** Usable counter: run lengths less the blind corners (0 when it does not fit). */
  counter_run_mm: number;
  points: WorkPoint[];
  triangle: WorkTriangle | null;
}

export interface KitchenLayouts {
  room_id: string;
  /** Empty with a reason when the room is not a closed four-cornered kitchen. */
  candidates: KitchenCandidate[];
  reason: string | null;
}

const D = () => KITCHEN_FIGURES.counter_depth_mm.value;
const A = () => KITCHEN_FIGURES.work_aisle_mm.value;
const fmt = (v: number) => Math.round(v).toLocaleString('en-IN');
const add = (p: Point, d: Point, k: number): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

interface Side {
  a: Point;
  b: Point;
  len: number;
  dir: Point;
  inward: Point;
  /** Free intervals along the side (mm from a), doors and low windows taken out. */
  free: [number, number][];
  /** Walls along the side: interval along the side and the wall id. */
  walls: { id: string; s0: number; s1: number }[];
}

/** The four inside sides of a rectangular room, with their free counter intervals. */
function roomSides(plan: PlanScene, analysis: PlanAnalysis, g: RoomGeom): Side[] | null {
  if (!g.rectangle || g.face === null) return null;
  const poly = dedupeCollinear(g.inner_polygon.length >= 3 ? g.inner_polygon : (g.polygon ?? []));
  if (poly.length !== 4) return null;
  const thick = new Map(plan.walls.map((w) => [w.id, w.thickness_mm]));
  const sides: Side[] = [];
  for (let i = 0; i < 4; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % 4]!;
    const len = dist(a, b);
    const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    let inward = { x: -dir.y, y: dir.x };
    const mid = add({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, inward, 10);
    if (!pointInPolygon(mid, poly)) inward = { x: dir.y, y: -dir.x };
    const along = (p: Point) => (p.x - a.x) * dir.x + (p.y - a.y) * dir.y;
    const off = (p: Point) => Math.abs((p.x - a.x) * -dir.y + (p.y - a.y) * dir.x);
    const parallel = (d: Point) => Math.abs(d.x * dir.y - d.y * dir.x) < 0.01;
    // Walls along this side: parallel, their centre line about half a thickness behind the face.
    const walls: Side['walls'] = [];
    for (const w of analysis.walls.values()) {
      const t = thick.get(w.wall.id) ?? 0;
      if (!parallel(w.dir) || off(w.a) > t / 2 + 5 || off(w.b) > t / 2 + 5) continue;
      const s0 = Math.max(0, Math.min(along(w.a), along(w.b)));
      const s1 = Math.min(len, Math.max(along(w.a), along(w.b)));
      if (s1 - s0 > 1) walls.push({ id: w.wall.id, s0, s1 });
    }
    walls.sort((x, y) => x.s0 - y.s0 || (x.id < y.id ? -1 : 1));
    // Openings on those walls block the counter (a window only when its sill is low).
    const blocked: [number, number][] = [];
    for (const o of analysis.openings) {
      if (!o.centre || !o.wall || !walls.some((w) => w.id === o.opening.wall_id)) continue;
      if (
        o.opening.kind === 'window' &&
        o.opening.sill_mm >= KITCHEN_FIGURES.counter_under_window_sill_mm.value
      )
        continue;
      const t = along(o.centre);
      blocked.push([t - o.opening.width_mm / 2, t + o.opening.width_mm / 2]);
    }
    sides.push({
      a,
      b,
      len,
      dir,
      inward,
      free: subtract([0, len], blocked).filter(
        ([s, e]) => e - s >= KITCHEN_FIGURES.min_counter_piece_mm.value,
      ),
      walls,
    });
  }
  return sides;
}

function dedupeCollinear(poly: readonly Point[]): Point[] {
  const out: Point[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[(i + n - 1) % n]!;
    const c = poly[i]!;
    const q = poly[(i + 1) % n]!;
    if (dist(p, c) < 1) continue;
    const cross = (c.x - p.x) * (q.y - c.y) - (c.y - p.y) * (q.x - c.x);
    if (Math.abs(cross) / Math.max(1, dist(p, c) * dist(c, q)) < 1e-3) continue;
    out.push(c);
  }
  return out;
}

function subtract(span: [number, number], cuts: [number, number][]): [number, number][] {
  let parts: [number, number][] = [span];
  for (const [c0, c1] of [...cuts].sort((x, y) => x[0] - y[0])) {
    const next: [number, number][] = [];
    for (const [s, e] of parts) {
      if (c1 <= s || c0 >= e) next.push([s, e]);
      else {
        if (c0 > s) next.push([s, c0]);
        if (c1 < e) next.push([c1, e]);
      }
    }
    parts = next;
  }
  return parts;
}

/** Counter pieces on a side between `lo` and `hi` (mm along it), one per wall it runs along. */
function runsOn(side: Side, lo: number, hi: number): CounterRun[] {
  const out: CounterRun[] = [];
  for (const [f0, f1] of side.free) {
    const s = Math.max(f0, lo);
    const e = Math.min(f1, hi);
    if (e - s < KITCHEN_FIGURES.min_counter_piece_mm.value) continue;
    const pieces = side.walls.length
      ? side.walls
          .map((w) => [Math.max(s, w.s0), Math.min(e, w.s1), w.id] as const)
          .filter(([x, y]) => y - x >= 1)
      : [[s, e, null] as const];
    for (const [x, y, id] of pieces) {
      const p0 = add(side.a, side.dir, x);
      const p1 = add(side.a, side.dir, y);
      out.push({
        wall_id: id,
        start_mm: Math.round(x),
        end_mm: Math.round(y),
        length_mm: Math.round(y - x),
        poly: [p0, p1, add(p1, side.inward, D()), add(p0, side.inward, D())],
      });
    }
  }
  return out;
}

/** Converts each run's side positions to positions along its wall (from the wall's node a). */
function toWallPositions(analysis: PlanAnalysis, runs: CounterRun[]): CounterRun[] {
  return runs.map((r) => {
    if (!r.wall_id) return r;
    const w = analysis.walls.get(r.wall_id);
    if (!w) return r;
    const t0 = projectOnWall(w, r.poly[0]!).t;
    const t1 = projectOnWall(w, r.poly[1]!).t;
    return { ...r, start_mm: Math.round(Math.min(t0, t1)), end_mm: Math.round(Math.max(t0, t1)) };
  });
}

/** Where on a run a work point goes: the start end, the middle or the far end. */
function pointOn(side: Side, run: CounterRun, at: 'start' | 'mid' | 'end', width: number): Point {
  const p0 = run.poly[0]!;
  const s0 = (p0.x - side.a.x) * side.dir.x + (p0.y - side.a.y) * side.dir.y;
  const s1 = s0 + run.length_mm;
  const t =
    run.length_mm < width || at === 'mid'
      ? (s0 + s1) / 2
      : at === 'start'
        ? s0 + width / 2
        : s1 - width / 2;
  return add(add(side.a, side.dir, t), side.inward, D());
}

const longest = (runs: CounterRun[]) =>
  [...runs].sort((x, y) => y.length_mm - x.length_mm || x.start_mm - y.start_mm)[0] ?? null;

/** The work triangle of three points (NKBA Guideline 3). */
export function workTriangle(points: readonly WorkPoint[]): WorkTriangle | null {
  const p = (k: WorkPoint['kind']) => points.find((x) => x.kind === k)?.at;
  const s = p('sink');
  const h = p('hob');
  const f = p('fridge');
  if (!s || !h || !f) return null;
  const legs: [number, number, number] = [
    Math.round(dist(s, h)),
    Math.round(dist(h, f)),
    Math.round(dist(f, s)),
  ];
  const total = legs[0] + legs[1] + legs[2];
  const lo = KITCHEN_FIGURES.triangle_leg_min_mm.value;
  const hi = KITCHEN_FIGURES.triangle_leg_max_mm.value;
  return {
    legs_mm: legs,
    total_mm: total,
    within:
      legs.every((l) => l >= lo && l <= hi) && total <= KITCHEN_FIGURES.triangle_total_max_mm.value,
  };
}

/** Usable counter length: the runs less one counter depth per blind corner (sub-task 6). */
export function counterRun(runs: readonly CounterRun[], corners = 0): number {
  return Math.max(0, runs.reduce((s, r) => s + r.length_mm, 0) - corners * D());
}

interface Built {
  runs: CounterRun[];
  corners: number;
  points: WorkPoint[];
}

/** Which layout kinds fit a room of inside size `w` by `h` (mm), openings ignored (generator). */
export function kitchenKindsFitting(w: number, h: number): KitchenLayoutKind[] {
  const one = D() + A();
  const two = 2 * D() + A();
  const isl = D() + A() + KITCHEN_FIGURES.island_depth_mm.value + A();
  const islLen = KITCHEN_FIGURES.island_min_length_mm.value + 2 * KITCHEN_FIGURES.walkway_mm.value;
  const out: KitchenLayoutKind[] = [];
  if (Math.max(w, h) >= two) out.push('parallel');
  if (w >= one && h >= one) out.push('l_shape');
  if ((w >= two && h >= one) || (h >= two && w >= one)) out.push('u_shape');
  if ((w >= isl && h >= islLen) || (h >= isl && w >= islLen)) out.push('island');
  if (Math.max(w, h) >= one) out.push('single_wall');
  return out;
}

function build(kind: KitchenLayoutKind, s: Side[], i: number): Built | null {
  const n = (k: number) => s[(k + 4) % 4]!;
  const depth = (k: number) => n(k + 1).len;
  const one = D() + A();
  const two = 2 * D() + A();
  if (kind === 'single_wall') {
    if (depth(i) < one) return null;
    const r = longest(runsOn(n(i), 0, n(i).len));
    if (!r) return null;
    return {
      runs: [r],
      corners: 0,
      points: [
        { kind: 'fridge', at: pointOn(n(i), r, 'start', KITCHEN_FIGURES.fridge_width_mm.value) },
        { kind: 'sink', at: pointOn(n(i), r, 'mid', KITCHEN_FIGURES.sink_width_mm.value) },
        { kind: 'hob', at: pointOn(n(i), r, 'end', KITCHEN_FIGURES.hob_width_mm.value) },
      ],
    };
  }
  if (kind === 'parallel') {
    if (i > 1 || depth(i) < two) return null;
    const ra = runsOn(n(i), 0, n(i).len);
    const rb = runsOn(n(i + 2), 0, n(i + 2).len);
    const la = longest(ra);
    const lb = longest(rb);
    if (!la || !lb) return null;
    return {
      runs: [...ra, ...rb],
      corners: 0,
      points: [
        { kind: 'fridge', at: pointOn(n(i), la, 'start', KITCHEN_FIGURES.fridge_width_mm.value) },
        { kind: 'sink', at: pointOn(n(i), la, 'mid', KITCHEN_FIGURES.sink_width_mm.value) },
        { kind: 'hob', at: pointOn(n(i + 2), lb, 'mid', KITCHEN_FIGURES.hob_width_mm.value) },
      ],
    };
  }
  if (kind === 'l_shape') {
    // Side i runs into the corner at its end; side i + 1 starts after the blind corner.
    if (depth(i) < one || depth(i + 1) < one) return null;
    const ra = runsOn(n(i), 0, n(i).len);
    const rb = runsOn(n(i + 1), D(), n(i + 1).len);
    const la = longest(ra);
    const lb = longest(rb);
    if (!la || !lb) return null;
    const corner =
      ra.some((r) => Math.abs(r.poly[1]!.x - n(i).b.x) + Math.abs(r.poly[1]!.y - n(i).b.y) < 2) &&
      rb.some((r) => dist(r.poly[0]!, add(n(i + 1).a, n(i + 1).dir, D())) < 2)
        ? 1
        : 0;
    return {
      runs: [...ra, ...rb],
      corners: corner,
      points: [
        { kind: 'fridge', at: pointOn(n(i), la, 'start', KITCHEN_FIGURES.fridge_width_mm.value) },
        { kind: 'sink', at: pointOn(n(i), la, 'mid', KITCHEN_FIGURES.sink_width_mm.value) },
        { kind: 'hob', at: pointOn(n(i + 1), lb, 'mid', KITCHEN_FIGURES.hob_width_mm.value) },
      ],
    };
  }
  if (kind === 'u_shape') {
    // Base i; arms i - 1 (meets the base at its end) and i + 1 (meets it at its start).
    if (depth(i) < one || n(i).len < two) return null;
    const base = runsOn(n(i), 0, n(i).len);
    const armA = runsOn(n(i - 1), 0, n(i - 1).len - D());
    const armB = runsOn(n(i + 1), D(), n(i + 1).len);
    const lbase = longest(base);
    const la = longest(armA);
    const lb = longest(armB);
    if (!lbase || !la || !lb) return null;
    const corners =
      (base.some((r) => dist(r.poly[0]!, n(i).a) < 2) ? 1 : 0) +
      (base.some((r) => dist(r.poly[1]!, n(i).b) < 2) ? 1 : 0);
    return {
      runs: [...armA, ...base, ...armB],
      corners,
      points: [
        { kind: 'sink', at: pointOn(n(i), lbase, 'mid', KITCHEN_FIGURES.sink_width_mm.value) },
        { kind: 'hob', at: pointOn(n(i - 1), la, 'mid', KITCHEN_FIGURES.hob_width_mm.value) },
        { kind: 'fridge', at: pointOn(n(i + 1), lb, 'end', KITCHEN_FIGURES.fridge_width_mm.value) },
      ],
    };
  }
  // Island: a wall run on side i and a free-standing counter across the aisle.
  const isl = D() + A() + KITCHEN_FIGURES.island_depth_mm.value + A();
  const walk = KITCHEN_FIGURES.walkway_mm.value;
  const side = n(i);
  const islLen = side.len - 2 * walk;
  if (depth(i) < isl || islLen < KITCHEN_FIGURES.island_min_length_mm.value) return null;
  const wall = runsOn(side, 0, side.len);
  const lw = longest(wall);
  if (!lw) return null;
  const near = D() + A();
  const far = near + KITCHEN_FIGURES.island_depth_mm.value;
  const q0 = add(side.a, side.dir, walk);
  const q1 = add(side.a, side.dir, walk + islLen);
  const island: CounterRun = {
    wall_id: null,
    start_mm: Math.round(walk),
    end_mm: Math.round(walk + islLen),
    length_mm: Math.round(islLen),
    poly: [
      add(q0, side.inward, near),
      add(q1, side.inward, near),
      add(q1, side.inward, far),
      add(q0, side.inward, far),
    ],
  };
  const islandMid = add(add(side.a, side.dir, walk + islLen / 2), side.inward, near);
  return {
    runs: [...wall, island],
    corners: 0,
    points: [
      { kind: 'fridge', at: pointOn(side, lw, 'start', KITCHEN_FIGURES.fridge_width_mm.value) },
      { kind: 'hob', at: pointOn(side, lw, 'mid', KITCHEN_FIGURES.hob_width_mm.value) },
      { kind: 'sink', at: islandMid },
    ],
  };
}

/**
 * The three work points on a layout's runs (sub-task 5): each run offers slots at its two ends
 * and its middle (on the counter front, NKBA's centre-front); sink, hob and fridge take three
 * slots, two on one run only when they are at least a work centre apart. The arrangement inside
 * the NKBA triangle with the shortest total wins; otherwise the one with the fewest legs outside
 * it, then the least distance outside. Deterministic: runs and slots in order, first best kept.
 */
export function arrangeWorkPoints(runs: readonly CounterRun[]): WorkPoint[] | null {
  const half = KITCHEN_FIGURES.fridge_width_mm.value / 2;
  const gap = (KITCHEN_FIGURES.sink_width_mm.value + KITCHEN_FIGURES.hob_width_mm.value) / 2;
  const slots: { run: number; t: number; at: Point }[] = [];
  runs.forEach((r, i) => {
    const [f0, f1] = r.wall_id === null ? [r.poly[0], r.poly[1]] : [r.poly[3], r.poly[2]];
    if (!f0 || !f1) return;
    const len = dist(f0, f1);
    const ts = len >= 2 * half ? [half, len / 2, len - half] : [len / 2];
    for (const t of ts)
      slots.push({ run: i, t, at: add(f0, { x: (f1.x - f0.x) / len, y: (f1.y - f0.y) / len }, t) });
  });
  if (slots.length < 3) return null;
  const lo = KITCHEN_FIGURES.triangle_leg_min_mm.value;
  const hi = KITCHEN_FIGURES.triangle_leg_max_mm.value;
  const max = KITCHEN_FIGURES.triangle_total_max_mm.value;
  const n = slots.length;
  const apart = (a: number, b: number) =>
    slots[a]!.run !== slots[b]!.run || Math.abs(slots[a]!.t - slots[b]!.t) >= gap;
  const d = new Array<number>(n * n);
  for (let a = 0; a < n; a++)
    for (let b = 0; b < n; b++) d[a * n + b] = dist(slots[a]!.at, slots[b]!.at);
  const miss = (l: number) => (l < lo ? lo - l : l > hi ? l - hi : 0);
  // The triangle does not depend on which point is which, so each set of three slots is tried
  // once (in slot order: sink, hob, fridge).
  let best: [number, number, number, number, number, number] | null = null;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      if (!apart(a, b)) continue;
      for (let c = b + 1; c < n; c++) {
        if (!apart(a, c) || !apart(b, c)) continue;
        const l0 = d[a * n + b]!;
        const l1 = d[b * n + c]!;
        const l2 = d[c * n + a]!;
        const total = l0 + l1 + l2;
        const misses =
          (miss(l0) > 0 ? 1 : 0) +
          (miss(l1) > 0 ? 1 : 0) +
          (miss(l2) > 0 ? 1 : 0) +
          (total > max ? 1 : 0);
        const out = Math.round(miss(l0) + miss(l1) + miss(l2) + Math.max(0, total - max));
        const t = Math.round(total);
        if (
          !best ||
          misses < best[0] ||
          (misses === best[0] && (out < best[1] || (out === best[1] && t < best[2])))
        )
          best = [misses, out, t, a, b, c];
      }
    }
  if (!best) return null;
  return [
    { kind: 'sink', at: slots[best[3]]!.at },
    { kind: 'hob', at: slots[best[4]]!.at },
    { kind: 'fridge', at: slots[best[5]]!.at },
  ];
}

function notFitting(kind: KitchenLayoutKind): string {
  const one = fmt(D() + A());
  const two = fmt(2 * D() + A());
  const isl = fmt(D() + A() + KITCHEN_FIGURES.island_depth_mm.value + A());
  switch (kind) {
    case 'single_wall':
      return `Room is too narrow for a counter and the work aisle in the guide (needs ${one} mm, or the walls are taken by doors).`;
    case 'parallel':
      return `Room is too narrow for two facing counters with the aisle in the guide (needs ${two} mm across, or doors take the walls).`;
    case 'l_shape':
      return `Room is too narrow for an L-shaped counter with the aisle in the guide (needs ${one} mm both ways, or doors take the walls).`;
    case 'u_shape':
      return `Room is too narrow for a U-shaped counter with the aisle in the guide (needs ${two} mm between the arms, or doors take the walls).`;
    case 'island':
      return `Room is too narrow for an island with the clearance in the guide (needs ${isl} mm from the wall, or the room is too short).`;
  }
}

/** Layout candidates for one kitchen room (sub-task 5). Deterministic. */
export function kitchenLayoutCandidates(
  plan: PlanScene,
  analysis: PlanAnalysis,
  roomId: string,
): KitchenLayouts {
  const g = analysis.rooms.find((r) => r.room.id === roomId);
  if (!g || g.face === null)
    return { room_id: roomId, candidates: [], reason: 'The room is not closed by walls yet.' };
  const sides = roomSides(plan, analysis, g);
  if (!sides)
    return {
      room_id: roomId,
      candidates: [],
      reason: 'Layouts are offered for four-cornered kitchens only for now.',
    };
  const candidates: KitchenCandidate[] = KITCHEN_LAYOUT_KINDS.map((kind) => {
    // The orientation whose work triangle is inside the guide, then the longest usable counter,
    // then the lowest side index.
    let best: (Built & { usable: number; ok: boolean }) | null = null;
    for (let i = 0; i < 4; i++) {
      const b = build(kind, sides, i);
      if (!b) continue;
      const usable = counterRun(b.runs, b.corners);
      const points = arrangeWorkPoints(b.runs) ?? b.points;
      const ok = workTriangle(points)?.within ?? false;
      if (!best || (ok && !best.ok) || (ok === best.ok && usable > best.usable))
        best = { ...b, points, usable, ok };
    }
    if (!best)
      return {
        kind,
        label: KITCHEN_LAYOUT_LABEL[kind],
        fits: false,
        reason: notFitting(kind),
        runs: [],
        counter_run_mm: 0,
        points: [],
        triangle: null,
      };
    return {
      kind,
      label: KITCHEN_LAYOUT_LABEL[kind],
      fits: true,
      reason: null,
      runs: toWallPositions(analysis, best.runs),
      counter_run_mm: Math.round(best.usable),
      points: best.points,
      triangle: workTriangle(best.points),
    };
  });
  return { room_id: roomId, candidates, reason: null };
}

/** PL-KIT-01 and PL-KIT-02 on one level (sub-task 6). Kitchens that are not closed or not
 * four-cornered are skipped (no misleading finding). */
export function kitchenFindings(plan: PlanScene, analysis: PlanAnalysis): PlanFinding[] {
  const out: PlanFinding[] = [];
  for (const g of analysis.rooms) {
    if (g.room.type !== 'kitchen' || g.face === null) continue;
    const k = kitchenLayoutCandidates(plan, analysis, g.room.id);
    if (k.reason) continue;
    const fit = k.candidates.filter((c) => c.fits);
    const min = KITCHEN_FIGURES.counter_run_min_mm.value;
    const best = fit.reduce((m, c) => Math.max(m, c.counter_run_mm), 0);
    if (!fit.length || best < min) {
      out.push({
        rule_id: 'PL-KIT-02',
        severity: 'warning',
        basis: 'assumption',
        message: fit.length
          ? `${g.room.name}: the longest usable counter any layout gives is about ${fmt(best)} mm, under the Tatva guide of ${fmt(min)} mm. ${PLUMBER_POINTER}`
          : `${g.room.name}: no kitchen layout fits with the counter depth and work aisle in the guide, so the counter cannot reach the Tatva guide of ${fmt(min)} mm. ${PLUMBER_POINTER}`,
        element_ids: [g.room.id],
        source: sourceLine(KITCHEN_FIGURES.counter_run_min_mm.basis),
      });
    }
    const tri = fit.filter((c) => c.triangle);
    if (tri.length && !tri.some((c) => c.triangle!.within)) {
      // The layout nearest the range: fewest legs outside it, then display order.
      const lo = KITCHEN_FIGURES.triangle_leg_min_mm.value;
      const hi = KITCHEN_FIGURES.triangle_leg_max_mm.value;
      const misses = (c: KitchenCandidate) =>
        c.triangle!.legs_mm.filter((l) => l < lo || l > hi).length;
      const closest = [...tri].sort(
        (a, b) =>
          misses(a) - misses(b) ||
          KITCHEN_LAYOUT_KINDS.indexOf(a.kind) - KITCHEN_LAYOUT_KINDS.indexOf(b.kind),
      )[0]!;
      out.push({
        rule_id: 'PL-KIT-01',
        severity: 'warning',
        basis: 'guideline',
        message: `${g.room.name}: no layout that fits puts the sink, hob and fridge within the work triangle in the guide (each leg ${fmt(KITCHEN_FIGURES.triangle_leg_min_mm.value)} to ${fmt(KITCHEN_FIGURES.triangle_leg_max_mm.value)} mm, ${fmt(KITCHEN_FIGURES.triangle_total_max_mm.value)} mm in all); the ${closest.label.toLowerCase()} layout gives legs of ${closest.triangle!.legs_mm.map(fmt).join(', ')} mm. ${PLUMBER_POINTER}`,
        element_ids: [g.room.id],
        source: sourceLine(KITCHEN_FIGURES.triangle_leg_min_mm.basis),
      });
    }
  }
  return out;
}
