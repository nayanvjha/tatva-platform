import type { PlanBrief } from '@tatva/contracts';
import { type NetMinimum, netMinimumMiss } from './net-minimums';
import type { Point } from '../../geometry';
import { interiorPoint } from '../analyse';
import { activeVastuPreferences, PASSAGE_MM, WALL_TYPES } from '../india';
import { kitchenKindsFitting } from '../kitchen';
import type { AdjacencyEdge } from './adjacency';
import { DOOR_ALONG_MM, deadEnds, trimRun } from './corridors';
import {
  bbox,
  centroid,
  clipToRect,
  collinearOverlap,
  isAxisRect,
  isSinglePiece,
  sharedAndLongest,
  polyArea,
  type Rect,
  sharedLength,
} from './geom';
import { type AccessPlan, type AccessRoom, PASSAGE_ID, planAccess } from './openings';
import type { Programme, ProgrammeRoom } from './programme';
import { mulberry32, shuffled } from './rng';
import { type LayoutStats, pairKey, type RoomStat, type ScoreResult, scoreLayout } from './score';
import { vastuFromPoints, type VastuScore } from './vastu-score';
import {
  measureFromLegacy,
  measureOnGrid,
  vastuComponent,
  type VastuGoal,
  type VastuMeasure,
} from './vastu-goal';
import { VASTU_SEED_SHARE } from '../vastu/mode';
import { type Frame, type StrategyKey, toWorld, zoneRooms } from './zoning';

/**
 * Layout search for generator v2 (DS-019 sub-task 6). Each strategy is a slicing structure of
 * horizontal and vertical cuts (bands across the entrance, rooms along each band, a corridor
 * between): its free parameters are band depths, room orders, the corridor's position, whether
 * the corridor is trimmed (giving L-shaped end rooms), and where attached bathrooms sit (a
 * bedroom with its bathroom in a corner is an L-shaped room of two cells). Cuts snap to a 50 mm
 * step as v1. Every cell is clipped by the envelope, so rooms along an angled or stepped boundary
 * become polygons. The search is bounded: a fixed number of layouts per strategy
 * (`SEARCH_BUDGET`, a tuning value, D-DS-161), sampled from a seeded generator, scored, and
 * ranked by score, then the Vastu tie-break when asked for, then the lowest candidate index.
 * BF-192: in follow or practical mode the score includes the Vastu component (weight 25 or 10),
 * and follow mode starts each strategy with Vastu-led samples.
 */

export const SEARCH_BUDGET = 360;
/** How many ranked layouts per strategy are kept for building and checking. */
export const KEEP = 12;
/** BF-043 (D-BF-0431): ranked layouts tried per strategy when the hard check hook is on (room
 * minimums now remove candidates, so more are tried before a strategy gives up). A tuning value. */
export const KEEP_HARD = 24;
const STEP = 50;
const snap = (v: number) => Math.round(v / STEP) * STEP;
const P = PASSAGE_MM;

export interface Cell {
  room: string;
  rect: Rect;
  poly: Point[];
}

export interface LayoutCtx {
  p: Programme;
  adj: AdjacencyEdge[];
  frame: Frame;
  brief: PlanBrief;
  entranceSegs: [Point, Point][];
  accessRooms: AccessRoom[];
  elders: boolean;
  seed: number;
  /** DS-021: cells fixed before the search (the stair hall), added to every layout. */
  fixed?: Cell[];
  /** DS-021: the room the floor is entered from when not a main door (the stair hall). */
  entryId?: string;
  /** DS-021: where a room's doors may go; its touch with other rooms is measured along these
   * segments only (the stair hall's landing edges). */
  doorSegs?: ReadonlyMap<string, readonly [Point, Point][]>;
  /** DS-021: added to a layout's score when ranking (wet rooms over the floor below). */
  bias?: (cells: Cell[]) => number;
  /** BF-043: regulation minimums inside the walls, by room id; a layout whose room cannot meet
   * one is dropped before ranking (only with the hard check hook). */
  netMin?: ReadonlyMap<string, NetMinimum>;
  /** BF-044: the floor before a fixed cell was carved out of `frame` (the car porch): outside
   * walls are measured against it, so a wall shared with the porch is not counted as outside. */
  outerPoly?: Point[];
  /** BF-192: Vastu as a goal (follow or practical); absent when off, so the search is unchanged. */
  vastuGoal?: VastuGoal | null;
}

export interface Candidate {
  strategy: StrategyKey;
  index: number;
  params: string;
  cells: Cell[];
  passageRects: Rect[];
  access: AccessPlan;
  stats: LayoutStats;
  quick: ScoreResult;
  vastu: VastuScore | null;
  /** DS-021: the ranking value when a bias applies (score plus bias); absent, the score. */
  rank?: number;
  /** DS-052: 1 when every kitchen fits a parallel, L, U or island layout (by size), else 0. */
  kitchenFit: number;
  /** BF-192: the Vastu measure when Vastu is a goal and a rule could be evaluated. */
  vastuMeasure?: VastuMeasure | null;
}

/**
 * DS-052 sub-task 9: whether every kitchen of a layout fits a layout better than a single wall,
 * read from the size of its largest cell less an internal wall (openings are not placed yet).
 * Used only to break ties between layouts of equal score (D-DS-286), so it never trades a room
 * minimum or any scored quality for a kitchen layout.
 */
export function kitchenFitOf(p: Programme, cells: readonly Cell[]): number {
  const wall = WALL_TYPES.interior.default_mm;
  for (const r of p.rooms) {
    if (r.type !== 'kitchen') continue;
    const own = cells.filter((c) => c.room === r.id);
    if (!own.length) return 0;
    const big = own.reduce((m, c) =>
      (c.rect.x1 - c.rect.x0) * (c.rect.y1 - c.rect.y0) >
      (m.rect.x1 - m.rect.x0) * (m.rect.y1 - m.rect.y0)
        ? c
        : m,
    );
    const kinds = kitchenKindsFitting(
      big.rect.x1 - big.rect.x0 - wall,
      big.rect.y1 - big.rect.y0 - wall,
    );
    if (!kinds.some((k) => k !== 'single_wall')) return 0;
  }
  return 1;
}

const isRectQ = (f: Frame) => isAxisRect(f.poly);

/** The x extent of the envelope between two heights (null when empty or in two pieces). */
function spanX(f: Frame, y0: number, y1: number): [number, number] | null {
  if (isRectQ(f)) return [0, f.W];
  const piece = clipToRect(f.poly, { x0: 0, x1: f.W, y0, y1 });
  if (!piece.length || !isSinglePiece(piece)) return null;
  const b = bbox(piece);
  // Whole mm, kept exact: the cells must cover the envelope.
  return [b.x0, b.x1];
}

/** v1's slicer: parts in proportion to weights on a 50 mm step, each at least its minimum. */
export function slice(length: number, weights: number[], minPart: number[]): number[] | null {
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const parts = weights.map((w, i) => Math.max(minPart[i]!, snap((length * w) / total)));
  let over = parts.reduce((a, b) => a + b, 0) - length;
  while (over > 0) {
    let best = -1;
    for (let i = 0; i < parts.length; i++) {
      if (
        parts[i]! - STEP >= minPart[i]! &&
        (best < 0 || parts[i]! - minPart[i]! > parts[best]! - minPart[best]!)
      )
        best = i;
    }
    if (best < 0) return null;
    parts[best] = parts[best]! - STEP;
    over -= STEP;
  }
  parts[parts.length - 1] = parts[parts.length - 1]! - over;
  if (parts[parts.length - 1]! < minPart[parts.length - 1]!) return null;
  return parts;
}

/** BF-044: a band's x extent with a car porch carved at a front corner: a band wholly beside
 * the porch runs from the porch's inner side (the clipped outline can carry a zero-width spike at
 * the porch's back corner, which `spanX` would read as the full width). */
function bandSpan(ctx: LayoutCtx, y0: number, y1: number): [number, number] | null {
  const porch = ctx.fixed?.find((c) => c.room === 'parking');
  if (!porch || y1 > porch.rect.y1) return spanX(ctx.frame, y0, y1);
  return porch.rect.x0 <= 0 ? [porch.rect.x1, ctx.frame.W] : [0, porch.rect.x0];
}

function frontSpan(ctx: LayoutCtx, dF: number): [number, number] | null {
  return bandSpan(ctx, 0, dF);
}

/** BF-044: with a car porch, the dining area (then the balcony) leaves a front band whose rooms
 * do not fit beside the porch; returns what left (empty without a porch). */
function porchCrowded(ctx: LayoutCtx, front: ProgrammeRoom[]): ProgrammeRoom[] {
  if (!ctx.fixed?.some((c) => c.room === 'parking')) return [];
  const out: ProgrammeRoom[] = [];
  for (const k of ['dining', 'balcony'] as const) {
    if (front.reduce((s, r) => s + minW(ctx, r), 0) <= frontWidth(ctx)) break;
    const i = front.findIndex((r) => r.key === k);
    if (i >= 0) out.push(...front.splice(i, 1));
  }
  return out;
}

/** The width the front band's rooms share (BF-044: less the car porch). */
function frontWidth(ctx: LayoutCtx): number {
  const porch = ctx.fixed?.find((c) => c.room === 'parking');
  return porch ? ctx.frame.W - (porch.rect.x1 - porch.rect.x0) : ctx.frame.W;
}

function need(ctx: LayoutCtx, r: ProgrammeRoom): number {
  return r.target_mm2 + (ctx.p.bathOf.get(r.id)?.target_mm2 ?? 0);
}

function minW(ctx: LayoutCtx, r: ProgrammeRoom): number {
  return ctx.p.bathOf.has(r.id) ? Math.max(r.min_width_mm, 3_000) : r.min_width_mm;
}

type Side = 'top' | 'bottom' | 'left' | 'right';

/**
 * A room rectangle as cells: one cell, or three when it has an attached bathroom (the bathroom
 * in a corner and the bedroom as two cells forming an L). `far` is the side away from the
 * room's door side; `along` the corner side across.
 */
function roomCells(
  ctx: LayoutCtx,
  r: ProgrammeRoom,
  rect: Rect,
  far: Side,
  along: Side,
): Cell[] | null {
  const bath = ctx.p.bathOf.get(r.id);
  if (!bath) return [{ room: r.id, rect, poly: [] }];
  const vertical = far === 'top' || far === 'bottom';
  // `across` runs along the far side; `deep` runs away from it.
  const across = vertical ? rect.x1 - rect.x0 : rect.y1 - rect.y0;
  const deep = vertical ? rect.y1 - rect.y0 : rect.x1 - rect.x0;
  const bw = Math.min(1_800, Math.max(1_200, snap(across * 0.42)));
  if (across - bw < 1_200) return null;
  const maxBh = Math.min(2_400, deep - 1_500);
  const bh = Math.min(maxBh, Math.max(1_500, snap(bath.target_mm2 / bw)));
  if (bh < 1_500 || bh > maxBh) return null;
  let b: Rect;
  let a: Rect;
  let c: Rect;
  if (vertical) {
    const atLeft = along === 'left';
    const bx0 = atLeft ? rect.x0 : rect.x1 - bw;
    const by0 = far === 'top' ? rect.y0 : rect.y1 - bh;
    b = { x0: bx0, x1: bx0 + bw, y0: by0, y1: by0 + bh };
    a = atLeft
      ? { x0: rect.x0 + bw, x1: rect.x1, y0: by0, y1: by0 + bh }
      : { x0: rect.x0, x1: rect.x1 - bw, y0: by0, y1: by0 + bh };
    c =
      far === 'top'
        ? { x0: rect.x0, x1: rect.x1, y0: rect.y0 + bh, y1: rect.y1 }
        : { x0: rect.x0, x1: rect.x1, y0: rect.y0, y1: rect.y1 - bh };
  } else {
    const atTop = along === 'top';
    const by0 = atTop ? rect.y0 : rect.y1 - bw;
    const bx0 = far === 'left' ? rect.x0 : rect.x1 - bh;
    b = { x0: bx0, x1: bx0 + bh, y0: by0, y1: by0 + bw };
    a = atTop
      ? { x0: bx0, x1: bx0 + bh, y0: rect.y0 + bw, y1: rect.y1 }
      : { x0: bx0, x1: bx0 + bh, y0: rect.y0, y1: rect.y1 - bw };
    c =
      far === 'left'
        ? { x0: rect.x0 + bh, x1: rect.x1, y0: rect.y0, y1: rect.y1 }
        : { x0: rect.x0, x1: rect.x1 - bh, y0: rect.y0, y1: rect.y1 };
  }
  return [
    { room: bath.id, rect: b, poly: [] },
    { room: r.id, rect: a, poly: [] },
    { room: r.id, rect: c, poly: [] },
  ];
}

interface RowRoom {
  r: ProgrammeRoom;
  x0: number;
  x1: number;
}

/** Rooms along a band from x0 to x1, door side `door` ('top' or 'bottom'). */
function row(
  ctx: LayoutCtx,
  rooms: ProgrammeRoom[],
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  door: 'top' | 'bottom',
  bathAlong: 'left' | 'right',
  out: Cell[],
  placed: RowRoom[],
): boolean {
  if (!rooms.length) return x1 - x0 <= 0;
  const h = y1 - y0;
  const ws = slice(
    x1 - x0,
    rooms.map((r) => need(ctx, r) / Math.max(1, h)),
    rooms.map((r) => minW(ctx, r)),
  );
  if (!ws) return false;
  let x = x0;
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i]!;
    const w = ws[i]!;
    const rect = { x0: x, x1: x + w, y0, y1 };
    const along: Side =
      rooms.length > 1 && i === 0
        ? 'left'
        : rooms.length > 1 && i === rooms.length - 1
          ? 'right'
          : bathAlong;
    const cells = roomCells(ctx, r, rect, door === 'top' ? 'bottom' : 'top', along);
    if (!cells) return false;
    out.push(...cells);
    placed.push({ r, x0: x, x1: x + w });
    x += w;
  }
  return true;
}

/** Rooms stacked down a column from y0 to y1, door side `door` ('left' or 'right'). */
function column(
  ctx: LayoutCtx,
  rooms: ProgrammeRoom[],
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  door: 'left' | 'right',
  bathAlong: 'top' | 'bottom',
  out: Cell[],
  placed: { r: ProgrammeRoom; y0: number; y1: number }[],
): boolean {
  if (!rooms.length) return true;
  const w = x1 - x0;
  if (rooms.some((r) => minW(ctx, r) > w)) return false;
  const hs = slice(
    y1 - y0,
    rooms.map((r) => need(ctx, r) / Math.max(1, w)),
    rooms.map((r) => Math.max(r.min_width_mm, ctx.p.bathOf.has(r.id) ? 3_000 : 0)),
  );
  if (!hs) return false;
  let y = y0;
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i]!;
    const rect = { x0, x1, y0: y, y1: y + hs[i]! };
    const along: Side = i === rooms.length - 1 ? 'bottom' : i === 0 ? 'top' : bathAlong;
    const cells = roomCells(ctx, r, rect, door === 'left' ? 'right' : 'left', along);
    if (!cells) return false;
    out.push(...cells);
    placed.push({ r, y0: y, y1: y + hs[i]! });
    y += hs[i]!;
  }
  return true;
}

/** Moves study, then bedrooms without a bathroom, out of a band that is too wide for them. */
function spill(
  ctx: LayoutCtx,
  list: ProgrammeRoom[],
  width: number,
): { kept: ProgrammeRoom[]; moved: ProgrammeRoom[] } {
  const kept = [...list];
  const moved: ProgrammeRoom[] = [];
  const total = () => kept.reduce((s, r) => s + minW(ctx, r), 0);
  // BF-044: the elders' bedroom and the common bathroom kept beside it stay together.
  const pair = eldersPair(ctx, list);
  while (total() > width && kept.length > 1) {
    const rev = [...kept].reverse();
    const pick =
      rev.find((r) => r.key === 'study') ??
      rev.find(
        (r) =>
          !ctx.p.bathOf.has(r.id) && r.key !== 'master_bedroom' && r.zone !== 'public' && !r.elders,
      ) ??
      rev.find(
        (r) => r.zone !== 'public' && r.key !== 'master_bedroom' && !(pair && pair.has(r.id)),
      );
    if (!pick) break;
    kept.splice(kept.indexOf(pick), 1);
    moved.push(pick);
  }
  return { kept, moved };
}

export interface Params {
  depthF: number;
  depthM: number;
  orderSeed: number;
  connector: number;
  trim: boolean;
  bathAlong: 0 | 1;
  corridor: 'left' | 'right' | 'centre';
  split: number;
  /** Move a band cut onto a corner of the envelope (a stepped or angled plot), when one is near. */
  align: boolean;
  /** BF-192 (follow mode, the first quarter of the budget): Vastu rooms are moved to the end of
   * their band nearest their accepted zone before slicing. Absent otherwise. */
  lead?: true;
}

const DEPTH_F = [1, 0.85, 1.15, 0.75, 1.3];
const DEPTH_M = [1, 0.8, 1.25];

function sampleParams(i: number, rand: () => number): Params {
  if (i === 0)
    return {
      depthF: 1,
      depthM: 1,
      orderSeed: 0,
      connector: 0.5,
      trim: true,
      bathAlong: 1,
      corridor: 'left',
      split: 0.5,
      align: true,
    };
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)]!;
  return {
    depthF: pick(DEPTH_F),
    depthM: pick(DEPTH_M),
    orderSeed: Math.floor(rand() * 1_000_000) + 1,
    connector: pick([0.5, 0.25, 0.75, 0, 1]),
    trim: rand() < 0.7,
    bathAlong: rand() < 0.5 ? 0 : 1,
    corridor: pick(['left', 'right', 'centre'] as const),
    split: pick([0.5, 0.35, 0.65]),
    align: rand() < 0.6,
  };
}

/** BF-044: the ids of the elders' bedroom (without its own bathroom) and the first common
 * bathroom when both are in `list`, else null. */
function eldersPair(ctx: LayoutCtx, list: readonly ProgrammeRoom[]): Set<string> | null {
  const e = list.find((r) => r.elders && !ctx.p.bathOf.has(r.id));
  const b = list.find((r) => r.key === 'bath_common');
  return e && b ? new Set([e.id, b.id]) : null;
}

/** BF-044 (D-BF-0442): in a band holding the elders' bedroom (without its own bathroom) and a
 * common bathroom, the bathroom moves next to the bedroom, so every order keeps them side by
 * side. Any other band is returned as it is. */
function eldersBeside(ctx: LayoutCtx, list: ProgrammeRoom[]): ProgrammeRoom[] {
  const e = list.findIndex((r) => r.elders && !ctx.p.bathOf.has(r.id));
  const b = list.findIndex((r) => r.key === 'bath_common');
  if (e < 0 || b < 0 || Math.abs(e - b) === 1) return list;
  const out = [...list];
  const [bath] = out.splice(b, 1);
  out.splice(out.indexOf(list[e]!) + 1, 0, bath!);
  return out;
}

/**
 * BF-192 Vastu-led seeds (D-BF-1922): with `q.lead`, each room named by an active rule moves to
 * the end of its band (or column) nearest the zone it would like, before slicing. Other rooms keep
 * their order. Without `q.lead` the list is returned as it is.
 */
function lead(
  ctx: LayoutCtx,
  q: Params,
  list: ProgrammeRoom[],
  axis: 'x' | 'y' = 'x',
): ProgrammeRoom[] {
  const targets = ctx.vastuGoal?.lead;
  if (!q.lead || !targets?.size || list.length < 2) return list;
  const mid = axis === 'x' ? ctx.frame.W / 2 : ctx.frame.D / 2;
  const side = (r: ProgrammeRoom) => {
    const t = targets.get(r.id);
    if (!t) return 1;
    return (axis === 'x' ? t.x : t.y) < mid ? 0 : 2;
  };
  return [...list]
    .map((r, i) => ({ r, i }))
    .sort((a, b) => side(a.r) - side(b.r) || a.i - b.i)
    .map((x) => x.r);
}

/**
 * BF-192 Vastu-led seeds, before slicing: with `q.lead`, a room named by an active rule moves to
 * the band (front to back) holding the depth of the zone it would like; `cuts` are the depths
 * between bands as shares of the frame's depth. Rooms attached to another room move with it (they
 * are never in a band). Without `q.lead` the bands are returned as they are.
 */
function leadBands(
  ctx: LayoutCtx,
  q: Params,
  bands: ProgrammeRoom[][],
  cuts: readonly number[],
): ProgrammeRoom[][] {
  const targets = ctx.vastuGoal?.lead;
  if (!q.lead || !targets?.size) return bands;
  const out = bands.map((b) => [...b]);
  for (const [id, t] of targets) {
    const from = out.findIndex((b) => b.some((r) => r.id === id));
    if (from < 0) continue;
    const share = t.y / Math.max(1, ctx.frame.D);
    let to = cuts.findIndex((c) => share < c);
    if (to < 0) to = cuts.length;
    if (to === from) continue;
    const i = out[from]!.findIndex((r) => r.id === id);
    const [room] = out[from]!.splice(i, 1);
    out[to]!.push(room!);
  }
  return out;
}

/** A room order: the base order for seed 0, otherwise a seeded shuffle. */
function order<T>(list: T[], seed: number, salt: number): T[] {
  if (seed === 0 || list.length < 2) return list;
  return shuffled(list, mulberry32((seed * 31 + salt) >>> 0));
}

const FRONT_ORDER = ['foyer', 'living', 'dining', 'kitchen', 'utility', 'balcony'];
const MIDDLE_ORDER = ['kitchen', 'utility', 'pooja', 'bath_common', 'store', 'study', 'bedroom'];
const BACK_RANK = (r: ProgrammeRoom) =>
  r.key === 'master_bedroom'
    ? 0
    : r.key === 'bath_common' || r.key === 'pooja' || r.key === 'store' || r.key === 'utility'
      ? 2
      : r.key === 'study'
        ? 4
        : 3;

function baseFront(list: ProgrammeRoom[]) {
  return [...list].sort((a, b) => FRONT_ORDER.indexOf(a.key) - FRONT_ORDER.indexOf(b.key));
}
function baseMiddle(list: ProgrammeRoom[]) {
  const rank = (r: ProgrammeRoom) => {
    const i = MIDDLE_ORDER.indexOf(r.key);
    return i < 0 ? MIDDLE_ORDER.length : i;
  };
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1));
}
function baseBack(list: ProgrammeRoom[]) {
  return [...list].sort((a, b) => BACK_RANK(a) - BACK_RANK(b) || (a.id < b.id ? -1 : 1));
}

interface Built {
  cells: Cell[];
  passageRects: Rect[];
}

function passageCell(rect: Rect): Cell {
  return { room: PASSAGE_ID, rect, poly: [] };
}

/** Strategy A: front (public), middle (service) with a connector, passage, back (private). */
function buildA(ctx: LayoutCtx, q: Params): Built | null {
  return buildAWith(ctx, q, ctx.frame.W) ?? withNarrowBack(ctx, (w) => buildAWith(ctx, q, w));
}

/** Retries a build with the back band's rooms spilled to fit the width at the back of the plot
 * (a stepped or splayed plot is narrower there). */
function withNarrowBack(ctx: LayoutCtx, fn: (w: number) => Built | null): Built | null {
  const f = ctx.frame;
  if (isRectQ(f)) return null;
  const s = spanX(f, Math.max(0, f.D - 3_000), f.D);
  if (!s || s[1] - s[0] >= f.W) return null;
  return fn(s[1] - s[0]);
}

function buildAWith(ctx: LayoutCtx, q: Params, backWidth: number): Built | null {
  const f = ctx.frame;
  const z0 = zoneRooms(ctx.p, 'A');
  const [lf, lm, lb] = leadBands(ctx, q, [z0.front, z0.middle, z0.back], [1 / 3, 2 / 3]);
  const z = { front: lf!, middle: lm!, back: lb! };
  const sp = spill(ctx, z.back, backWidth);
  // BF-044: beside a car porch, a front band too wide sends its dining area behind the living.
  const frontA = [...z.front];
  const moveA = porchCrowded(ctx, frontA);
  const middle = lead(
    ctx,
    q,
    order(baseMiddle([...z.middle, ...sp.moved, ...moveA]), q.orderSeed, 2),
  );
  const front = lead(ctx, q, order(baseFront(frontA), q.orderSeed, 1));
  const back = eldersBeside(ctx, lead(ctx, q, order(baseBack(sp.kept), q.orderSeed, 3)));
  const dem = (l: ProgrammeRoom[]) => l.reduce((s, r) => s + need(ctx, r), 0);
  const minM = sp.moved.some((r) => r.habitable) ? 3_000 : 1_800;
  const depths = slice(
    f.D - P,
    [dem(front) * q.depthF, dem(middle) * q.depthM, dem(back)],
    [3_000, minM, 3_000],
  );
  if (!depths) return null;
  let cuts = [depths[0]!, depths[0]! + depths[1]!, depths[0]! + depths[1]! + P];
  if (q.align) cuts = alignCuts(f, cuts, [null, P], [3_000, minM, P, 3_000]);
  const [dF, m1, p1] = cuts as [number, number, number];
  const m0 = dF;
  const cells: Cell[] = [];
  const along = q.bathAlong ? 'right' : 'left';
  const fs = frontSpan(ctx, dF);
  if (!fs) return null;
  const frontPlaced: RowRoom[] = [];
  if (!row(ctx, front, fs[0], fs[1], 0, dF, 'bottom', along, cells, frontPlaced)) return null;
  const ms = bandSpan(ctx, m0, m1);
  if (!ms) return null;
  const ci = Math.round(q.connector * middle.length);
  const left = middle.slice(0, ci);
  const right = middle.slice(ci);
  const avail = ms[1] - ms[0] - P;
  let cx = !left.length
    ? ms[0]
    : !right.length
      ? ms[1] - P
      : ms[0] + snap((dem(left) / Math.max(1, dem(middle))) * avail);
  cx = Math.max(ms[0], Math.min(ms[1] - P, cx));
  const placedM: RowRoom[] = [];
  if (!row(ctx, left, ms[0], cx, m0, m1, 'bottom', along, cells, placedM)) return null;
  if (!row(ctx, right, cx + P, ms[1], m0, m1, 'bottom', along, cells, placedM)) return null;
  const connector: Rect = { x0: cx, x1: cx + P, y0: m0, y1: m1 };
  const ps = bandSpan(ctx, m1, p1);
  const bs = bandSpan(ctx, p1, f.D);
  if (!ps || !bs) return null;
  const placedB: RowRoom[] = [];
  const backCells: Cell[] = [];
  if (!row(ctx, back, bs[0], bs[1], p1, f.D, 'top', along, backCells, placedB)) return null;
  const strip = trimStrip(ctx, q, ps, m1, p1, placedB, [[cx, cx + P]], backCells);
  cells.push(...backCells);
  const rects = [connector, ...strip];
  for (const r of rects) cells.push(passageCell(r));
  return { cells, passageRects: rects };
}

/** The passage strip, trimmed to the rooms below it when asked (end pieces join the end rooms). */
function trimStrip(
  _ctx: LayoutCtx,
  q: Params,
  ps: [number, number],
  y0: number,
  y1: number,
  served: RowRoom[],
  keep: [number, number][],
  roomCellsOut: Cell[],
): Rect[] {
  const run = q.trim
    ? trimRun(
        ps[0],
        ps[1],
        served.map((s) => [s.x0, s.x1] as [number, number]),
        keep,
      )
    : null;
  if (!run) return [{ x0: ps[0], x1: ps[1], y0, y1 }];
  const first = served[0]!;
  const last = served[served.length - 1]!;
  if (run[0] > ps[0]) {
    const owner = first.x0 <= run[0] - 300 ? first.r.id : null;
    if (!owner) return [{ x0: ps[0], x1: ps[1], y0, y1 }];
    roomCellsOut.push({ room: owner, rect: { x0: ps[0], x1: run[0], y0, y1 }, poly: [] });
  }
  if (run[1] < ps[1]) {
    const owner = last.x1 >= run[1] + 300 ? last.r.id : null;
    if (!owner) {
      // Undo the left piece too: keep the whole strip.
      if (run[0] > ps[0]) roomCellsOut.pop();
      return [{ x0: ps[0], x1: ps[1], y0, y1 }];
    }
    roomCellsOut.push({ room: owner, rect: { x0: run[1], x1: ps[1], y0, y1 }, poly: [] });
  }
  return [{ x0: run[0], x1: run[1], y0, y1 }];
}

/** Strategy B: front (public with kitchen), passage, back (private with services). */
function buildB(ctx: LayoutCtx, q: Params): Built | null {
  return buildBWith(ctx, q, ctx.frame.W) ?? withNarrowBack(ctx, (w) => buildBWith(ctx, q, w));
}

function buildBWith(ctx: LayoutCtx, q: Params, backWidth: number): Built | null {
  const f = ctx.frame;
  const z0 = zoneRooms(ctx.p, 'B');
  const [bf, bb] = leadBands(ctx, q, [z0.front, z0.back], [1 / 2]);
  const z = { front: bf!, back: bb! };
  const spB = spill(ctx, z.back, backWidth);
  const frontList = [...z.front, ...spB.moved];
  const backList = [...spB.kept];
  // A front band too wide gives up its utility, store and pooja to the back band.
  const width = (l: ProgrammeRoom[]) => l.reduce((s, r) => s + minW(ctx, r), 0);
  const fw = frontWidth(ctx);
  for (const k of ['utility', 'store', 'pooja'] as const) {
    if (width(frontList) <= fw) break;
    const i = frontList.findIndex((r) => r.key === k);
    if (i >= 0) backList.push(...frontList.splice(i, 1));
  }
  if (width(frontList) > fw) return null;
  const front = lead(ctx, q, order(baseFront(frontList), q.orderSeed, 1));
  const back = eldersBeside(ctx, lead(ctx, q, order(baseBack(backList), q.orderSeed, 3)));
  const dem = (l: ProgrammeRoom[]) => l.reduce((s, r) => s + need(ctx, r), 0);
  const minF = 3_000;
  const depths = slice(f.D - P, [dem(front) * q.depthF, dem(back)], [minF, 3_000]);
  if (!depths) return null;
  let cutsB = [depths[0]!, depths[0]! + P];
  if (q.align) cutsB = alignCuts(f, cutsB, [P], [minF, P, 3_000]);
  const [dF, p1] = cutsB as [number, number];
  const cells: Cell[] = [];
  const along = q.bathAlong ? 'right' : 'left';
  const fs = frontSpan(ctx, dF);
  if (!fs) return null;
  const placedF: RowRoom[] = [];
  if (!row(ctx, front, fs[0], fs[1], 0, dF, 'bottom', along, cells, placedF)) return null;
  const ps = bandSpan(ctx, dF, p1);
  const bs = bandSpan(ctx, p1, f.D);
  if (!ps || !bs) return null;
  const placedB: RowRoom[] = [];
  const backCells: Cell[] = [];
  if (!row(ctx, back, bs[0], bs[1], p1, f.D, 'top', along, backCells, placedB)) return null;
  // The strip must also reach a hall room in the front band.
  const hall =
    placedF.find((x) => x.r.key === 'living') ?? placedF.find((x) => x.r.key === 'dining');
  const keep: [number, number][] = hall
    ? [
        [
          Math.max(hall.x0, hall.x1 - DOOR_ALONG_MM - 100),
          Math.min(hall.x1, hall.x0 + DOOR_ALONG_MM + 100),
        ],
      ]
    : [];
  const strip = trimStrip(ctx, q, ps, dF, p1, placedB, keep, backCells);
  cells.push(...backCells);
  for (const r of strip) cells.push(passageCell(r));
  return { cells, passageRects: strip };
}

/** Strategy C: front (public with kitchen) and a corridor from front to back with rooms off it. */
function buildC(ctx: LayoutCtx, q: Params): Built | null {
  const f = ctx.frame;
  const z0 = zoneRooms(ctx.p, 'C');
  const [cf, cb] = leadBands(ctx, q, [z0.front, z0.back], [1 / 3]);
  const frontList = [...cf!];
  const restList = [...cb!];
  // A front band too wide sends its kitchen to the corridor.
  if (frontList.reduce((s, r) => s + minW(ctx, r), 0) > frontWidth(ctx)) {
    const i = frontList.findIndex((r) => r.key === 'kitchen');
    if (i >= 0) restList.unshift(...frontList.splice(i, 1));
  }
  // BF-044: beside a car porch, then its dining area too.
  restList.unshift(...porchCrowded(ctx, frontList));
  const front = lead(ctx, q, order(baseFront(frontList), q.orderSeed, 1));
  const rest = eldersBeside(ctx, lead(ctx, q, order(baseBack(restList), q.orderSeed, 3), 'y'));
  const dem = (l: ProgrammeRoom[]) => l.reduce((s, r) => s + need(ctx, r), 0);
  const depths = slice(f.D, [dem(front) * q.depthF, dem(rest)], [3_000, 3_000]);
  if (!depths) return null;
  let cutsC = [depths[0]!];
  if (q.align) cutsC = alignCuts(f, cutsC, [], [3_000, 3_000]);
  const [dF] = cutsC as [number];
  const cells: Cell[] = [];
  const along = q.bathAlong ? 'right' : 'left';
  const fs = frontSpan(ctx, dF);
  if (!fs) return null;
  const placedF: RowRoom[] = [];
  if (!row(ctx, front, fs[0], fs[1], 0, dF, 'bottom', along, cells, placedF)) return null;
  const cs = bandSpan(ctx, dF, f.D);
  if (!cs) return null;
  const width = cs[1] - cs[0];
  let cx: number;
  let leftRooms: ProgrammeRoom[] = [];
  let rightRooms: ProgrammeRoom[] = [];
  if (q.corridor === 'left') {
    cx = cs[0];
    rightRooms = rest;
  } else if (q.corridor === 'right') {
    cx = cs[1] - P;
    leftRooms = rest;
  } else {
    let k = Math.max(1, Math.min(rest.length - 1, Math.round(q.split * rest.length)));
    // BF-044: never split the elders' bedroom from the common bathroom beside it.
    const ep = eldersPair(ctx, rest);
    if (ep && ep.has(rest[k - 1]!.id) && ep.has(rest[k]!.id))
      k = k + 1 <= rest.length - 1 ? k + 1 : k - 1;
    leftRooms = rest.slice(0, k);
    rightRooms = rest.slice(k);
    cx = cs[0] + snap((dem(leftRooms) / Math.max(1, dem(rest))) * (width - P));
    cx = Math.max(cs[0], Math.min(cs[1] - P, cx));
    if (!leftRooms.length || !rightRooms.length) return null;
  }
  const bathAlong = q.bathAlong ? 'bottom' : 'top';
  const placedL: { r: ProgrammeRoom; y0: number; y1: number }[] = [];
  const placedR: { r: ProgrammeRoom; y0: number; y1: number }[] = [];
  const colCells: Cell[] = [];
  if (!column(ctx, leftRooms, cs[0], cx, dF, f.D, 'right', bathAlong, colCells, placedL))
    return null;
  if (!column(ctx, rightRooms, cx + P, cs[1], dF, f.D, 'left', bathAlong, colCells, placedR))
    return null;
  // Trim the corridor below the last door; the piece joins a bottom room.
  let corridor: Rect = { x0: cx, x1: cx + P, y0: dF, y1: f.D };
  if (q.trim) {
    const lastTop = Math.max(
      ...[placedL, placedR].filter((l) => l.length).map((l) => l[l.length - 1]!.y0),
    );
    const yEnd = Math.min(f.D, Math.ceil((lastTop + DOOR_ALONG_MM) / STEP) * STEP);
    const owner = placedL.length ? placedL[placedL.length - 1]! : placedR[placedR.length - 1]!;
    if (f.D - yEnd >= 300 && yEnd - dF >= P) {
      corridor = { x0: cx, x1: cx + P, y0: dF, y1: yEnd };
      colCells.push({
        room: owner.r.id,
        rect: { x0: cx, x1: cx + P, y0: yEnd, y1: f.D },
        poly: [],
      });
    }
  }
  if (cx > cs[0] && !leftRooms.length) return null;
  if (cx + P < cs[1] && !rightRooms.length) return null;
  cells.push(...colCells, passageCell(corridor));
  return { cells, passageRects: [corridor] };
}

/** Heights of the envelope's corners strictly inside its depth (where bands may want to cut). */
function cornerYs(f: Frame): number[] {
  if (isRectQ(f)) return [];
  return [...new Set(f.poly.map((p) => p.y))].filter((y) => y > 0 && y < f.D).sort((a, b) => a - b);
}

/**
 * Moves one cut (with the cuts tied to it) onto the nearest envelope corner height within 1.5 m,
 * keeping every band at least its minimum. `cuts` run down the plan; `tied[i]` is the offset of
 * cut i + 1 from cut i when the two move together (a passage), else null.
 */
function alignCuts(f: Frame, cuts: number[], tied: (number | null)[], mins: number[]): number[] {
  const ys = cornerYs(f);
  if (!ys.length) return cuts;
  let best: { cuts: number[]; d: number } | null = null;
  for (let i = 0; i < cuts.length; i++) {
    for (const v of ys) {
      const d = Math.abs(v - cuts[i]!);
      if (d === 0 || d > 1_500 || (best && d >= best.d)) continue;
      const shift = v - cuts[i]!;
      const next = [...cuts];
      // Move cut i and every cut tied to it (before and after).
      let lo = i;
      while (lo > 0 && tied[lo - 1] !== null) lo--;
      let hi = i;
      while (hi < cuts.length - 1 && tied[hi] !== null) hi++;
      for (let k = lo; k <= hi; k++) next[k] = next[k]! + shift;
      const edges = [0, ...next, f.D];
      let ok = true;
      for (let k = 0; k + 1 < edges.length; k++)
        if (edges[k + 1]! - edges[k]! < mins[k]! - 1) ok = false;
      if (ok) best = { cuts: next, d };
    }
  }
  return best ? best.cuts : cuts;
}

const BUILDERS: Record<StrategyKey, (ctx: LayoutCtx, q: Params) => Built | null> = {
  A: buildA,
  B: buildB,
  C: buildC,
};

/** Clips every cell by the envelope and checks the pieces; null when the layout is unusable. */
export function clipCells(ctx: LayoutCtx, built: Built): Cell[] | null {
  const f = ctx.frame;
  const rectQ = isRectQ(f);
  const out: Cell[] = [];
  for (const c of built.cells) {
    if (c.rect.x1 - c.rect.x0 < 1 || c.rect.y1 - c.rect.y0 < 1) continue;
    let poly: Point[];
    if (rectQ) {
      if (c.rect.x0 < 0 || c.rect.y0 < 0 || c.rect.x1 > f.W || c.rect.y1 > f.D) return null;
      poly = [
        { x: c.rect.x0, y: c.rect.y0 },
        { x: c.rect.x1, y: c.rect.y0 },
        { x: c.rect.x1, y: c.rect.y1 },
        { x: c.rect.x0, y: c.rect.y1 },
      ];
    } else {
      poly = clipToRect(f.poly, c.rect);
      if (!poly.length) continue;
      if (!isSinglePiece(poly)) return null;
      if (polyArea(poly) < 50_000) return null;
    }
    out.push({ ...c, poly });
  }
  return out;
}

function sharedWithSegs(poly: readonly Point[], segs: readonly [Point, Point][]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    for (const [c, d] of segs) s += collinearOverlap(a, b, c, d);
  }
  return s;
}

/** Room statistics from cells, the access plan and the passage's dead ends. */
function evaluate(
  ctx: LayoutCtx,
  strategy: StrategyKey,
  index: number,
  params: string,
  cells: Cell[],
  passageRects: Rect[],
): Candidate | null {
  const ids = [...ctx.p.rooms.map((r) => r.id), PASSAGE_ID];
  const byRoom = new Map<string, Cell[]>();
  for (const c of cells) byRoom.set(c.room, [...(byRoom.get(c.room) ?? []), c]);
  for (const id of ids) if (!byRoom.get(id)?.length) return null;
  // Pieces of one room must join along a wall.
  for (const [, list] of byRoom) {
    if (list.length < 2) continue;
    const joined = new Set([0]);
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < list.length; i++) {
        if (joined.has(i)) continue;
        for (const j of joined)
          if (sharedLength(list[i]!.poly, list[j]!.poly) >= 300) {
            joined.add(i);
            grew = true;
            break;
          }
      }
    }
    if (joined.size < list.length) return null;
  }
  const rooms = new Map<string, RoomStat>();
  let passageArea = 0;
  for (const id of ids) {
    const list = byRoom.get(id)!;
    let area = 0;
    let cx = 0;
    let cy = 0;
    let ext = 0;
    const pts: Point[] = [];
    for (const c of list) {
      const a = polyArea(c.poly);
      const ce = centroid(c.poly);
      area += a;
      cx += ce.x * a;
      cy += ce.y * a;
      ext += sharedLength(c.poly, ctx.outerPoly ?? ctx.frame.poly);
      pts.push(...c.poly);
    }
    const b = bbox(pts);
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (id === PASSAGE_ID) {
      passageArea = area;
      continue;
    }
    const r = ctx.p.rooms.find((x) => x.id === id)!;
    if (area < r.min_area_mm2 * 0.6) return null;
    if (Math.min(w, h) < Math.min(r.min_width_mm, 1_000) - 1) return null;
    const nm = ctx.netMin?.get(id);
    if (nm && netMinimumMiss(nm, area, w, h)) return null;
    rooms.set(id, {
      area,
      w,
      h,
      fill: w * h > 0 ? area / (w * h) : 0,
      exterior: ext,
      centre: { x: cx / Math.max(1, area), y: cy / Math.max(1, area) },
    });
  }
  const shared = new Map<string, number>();
  const longest = new Map<string, number>();
  for (let i = 0; i < cells.length; i++)
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i]!;
      const b = cells[j]!;
      if (a.room === b.room) continue;
      const [s, m] = sharedAndLongest(a.poly, b.poly);
      if (s > 0) {
        const k = pairKey(a.room, b.room);
        shared.set(k, (shared.get(k) ?? 0) + s);
        longest.set(k, Math.max(longest.get(k) ?? 0, m));
      }
    }
  const entrance = new Map<string, number>();
  for (const c of cells) {
    const s = sharedWithSegs(c.poly, ctx.entranceSegs);
    if (s > 0) entrance.set(c.room, (entrance.get(c.room) ?? 0) + s);
  }
  const segs = ctx.doorSegs;
  const touchOf = segs?.size
    ? (a: string, b: string) => {
        const s = segs.get(a) ?? segs.get(b);
        if (!s) return longest.get(pairKey(a, b)) ?? 0;
        const other = segs.has(a) ? b : a;
        let best = 0;
        for (const c of cells)
          if (c.room === other) best = Math.max(best, sharedWithSegs(c.poly, s));
        return best;
      }
    : (a: string, b: string) => longest.get(pairKey(a, b)) ?? 0;
  const access = planAccess(
    ctx.accessRooms,
    touchOf,
    (a) => entrance.get(a) ?? 0,
    ctx.elders,
    ctx.entryId,
  );
  if (!access.entry || access.unreachable.length) return null;
  const doors: [string, string][] = [
    [access.entry, 'outside'],
    // BF-044: the car porch opens to the road (its wide opening is placed with the doors).
    ...ctx.p.rooms
      .filter((r) => r.key === 'parking')
      .map((r) => [r.id, 'outside'] as [string, string]),
    ...access.links.map(([c, p]) => [c, p] as [string, string]),
  ];
  // Dead ends: connections of each corridor rectangle with the rooms it serves.
  const served = new Set(
    access.links
      .filter(([c, p]) => c === PASSAGE_ID || p === PASSAGE_ID)
      .map(([c, p]) => (c === PASSAGE_ID ? p : c)),
  );
  const connections: { cell: number; lo: number; hi: number }[] = [];
  passageRects.forEach((pr, i) => {
    const alongX = pr.x1 - pr.x0 >= pr.y1 - pr.y0;
    for (const c of cells) {
      if (!served.has(c.room)) continue;
      const touches = alongX
        ? (c.rect.y1 === pr.y0 || c.rect.y0 === pr.y1) && c.rect.x0 < pr.x1 && c.rect.x1 > pr.x0
        : (c.rect.x1 === pr.x0 || c.rect.x0 === pr.x1) && c.rect.y0 < pr.y1 && c.rect.y1 > pr.y0;
      if (!touches) continue;
      const lo = alongX ? Math.max(c.rect.x0, pr.x0) : Math.max(c.rect.y0, pr.y0);
      const hi = alongX ? Math.min(c.rect.x1, pr.x1) : Math.min(c.rect.y1, pr.y1);
      if (hi - lo >= 900) connections.push({ cell: i, lo, hi });
    }
  });
  const stats: LayoutStats = {
    rooms,
    shared,
    entrance,
    doors,
    passageArea,
    deadEndsMm: deadEnds(passageRects, connections),
    relaxed: access.relaxed,
  };
  const quick = scoreLayout(ctx.p, ctx.adj, stats, false);
  if (quick.mustMissing.length) return null;
  let vastu: VastuScore | null = null;
  const vastuPrefs = activeVastuPreferences(ctx.brief);
  if (vastuPrefs.length && ctx.frame.topFacing) {
    const world = ctx.frame.poly.map((p) => toWorld(ctx.frame, p));
    const wb = bbox(world);
    vastu = vastuFromPoints(
      true,
      ctx.frame.topFacing,
      wb,
      ctx.p.rooms.map((r) => {
        const list = byRoom.get(r.id)!;
        const big = [...list].sort((a, b) => polyArea(b.poly) - polyArea(a.poly))[0]!;
        return { name: r.name, type: r.type, at: toWorld(ctx.frame, interiorPoint(big.poly)) };
      }),
      vastuPrefs,
    );
  }
  // BF-192: Vastu as a weighted goal in the ranking score (follow or practical). An error in the
  // measure drops only the Vastu component for this candidate (spec section 14).
  let vastuMeasure: VastuMeasure | null = null;
  let ranked = quick;
  const goal = ctx.vastuGoal;
  if (goal) {
    try {
      vastuMeasure =
        goal.engine === 'v1'
          ? measureFromLegacy(vastu)
          : measureOnGrid(
              goal,
              ctx.p.rooms.map((r) => ({
                id: r.id,
                type: r.type,
                polys: byRoom.get(r.id)!.map((c) => c.poly.map((pt) => toWorld(ctx.frame, pt))),
              })),
            );
    } catch {
      vastuMeasure = null;
    }
    if (vastuMeasure)
      ranked = scoreLayout(ctx.p, ctx.adj, stats, false, vastuComponent(goal, vastuMeasure));
  }
  const cand: Candidate = {
    strategy,
    index,
    params,
    cells,
    passageRects,
    access,
    stats,
    quick: ranked,
    vastu,
    kitchenFit: kitchenFitOf(ctx.p, cells),
    ...(goal ? { vastuMeasure } : {}),
  };
  if (ctx.bias) cand.rank = ranked.score + ctx.bias(cells);
  return cand;
}

/** Ranking: main score (DS-021: plus the bias, when one applies), then (when asked for) Vastu
 * preferences met, then (DS-052) a kitchen that fits a layout better than a single wall, then
 * candidate index. */
export function better(a: Candidate, b: Candidate): number {
  const ra = a.rank ?? a.quick.score;
  const rb = b.rank ?? b.quick.score;
  if (ra !== rb) return rb - ra;
  const va = a.vastu?.met ?? 0;
  const vb = b.vastu?.met ?? 0;
  if (va !== vb) return vb - va;
  if (a.kitchenFit !== b.kitchenFit) return b.kitchenFit - a.kitchenFit;
  return a.index - b.index;
}

export interface SearchResult {
  ranked: Candidate[];
  evaluated: number;
  timedOut: boolean;
}

/** The bounded search for one strategy. */
export function searchStrategy(
  ctx: LayoutCtx,
  strategy: StrategyKey,
  budget: number = SEARCH_BUDGET,
  overTime: () => boolean = () => false,
): SearchResult {
  const rand = mulberry32((ctx.seed ^ (strategy.charCodeAt(0) * 0x9e3779b1)) >>> 0);
  const seen = new Set<string>();
  const ranked: Candidate[] = [];
  let evaluated = 0;
  let attempts = 0;
  const maxAttempts = budget * 3;
  // BF-192 (D-BF-1922): in follow mode the first quarter of the evaluated samples are Vastu-led.
  // The sample count and the seeded randomness are unchanged.
  const leadCount =
    ctx.vastuGoal?.mode === 'follow' && ctx.vastuGoal.lead.size
      ? Math.floor(budget * VASTU_SEED_SHARE)
      : 0;
  while (evaluated < budget && attempts < maxAttempts) {
    attempts++;
    if (attempts % 16 === 0 && overTime()) return { ranked, evaluated, timedOut: true };
    const q = sampleParams(attempts - 1, rand);
    if (evaluated < leadCount) q.lead = true;
    const key = JSON.stringify(q);
    if (seen.has(key)) continue;
    seen.add(key);
    const built = BUILDERS[strategy](ctx, q);
    if (!built) continue;
    const clipped = clipCells(ctx, built);
    if (!clipped) continue;
    const cells = ctx.fixed ? [...clipped, ...ctx.fixed] : clipped;
    evaluated++;
    const cand = evaluate(ctx, strategy, attempts - 1, key, cells, built.passageRects);
    if (!cand) continue;
    ranked.push(cand);
    ranked.sort(better);
    if (ranked.length > KEEP * 4) ranked.length = KEEP * 4;
  }
  return { ranked, evaluated, timedOut: false };
}
