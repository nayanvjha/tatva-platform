import type { Facing, PlanBrief, PlanSite } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { PASSAGE_MM } from '../india';
import { EXTERIOR_WALL_MM } from '../model';
import { offsetRing, ringArea, unit } from '../offset';
import { classifyEdges, type SiteEnvelope } from '../site';
import { bbox, clipToRect, isSinglePiece, polyArea, tidy } from './geom';
import { buildProgramme, type Programme, type ProgrammeRoom } from './programme';

/**
 * Zoning for generator v2 (DS-019 sub-task 5).
 *
 * The frame: rooms are laid out in a local frame where the entrance side is the top. The entrance
 * side is the site's `entrance_edge`; otherwise its main (widest) road edge; otherwise the top of
 * the plan, as v1. The plan is turned by whole quarter turns only, so an angled entrance edge uses
 * the nearest side. Compass directions are never inferred: the person's `facing` (which way the
 * entrance side faces) is only turned into the facing of the sheet's top, which the checks and the
 * Vastu preference score read.
 *
 * Zones: public rooms (foyer, living, dining, balcony) at the entrance, private rooms (bedrooms)
 * away from it, service rooms (kitchen, utility, baths) where they reach an outside wall.
 */

export type Quarter = 0 | 1 | 2 | 3;

export interface Frame {
  /** The outer walls' centre line in the local frame (entrance at the top), whole mm. */
  poly: Point[];
  W: number;
  D: number;
  quarter: Quarter;
  /** Translation applied after the turn (world to local). */
  dx: number;
  dy: number;
  /** The entrance side's outward direction in the world (sheet) frame. */
  entranceWorld: Point;
  /** Which way the sheet's top faces, from the person's facing; null when not given. */
  topFacing: Facing | null;
  /** True when the entrance came from the site (edge or road); false: the top of the plan. */
  entranceFromSite: boolean;
  /** BF-042: how the frame was shrunk to the allowed footprint (null: no cap given). */
  cap?: FrameCap | null;
}

/** BF-042 (D-BF-0420): the frame shrink to the allowed footprint. Areas are outer faces. */
export interface FrameCap {
  cap_mm2: number;
  /** Outer area before and after the shrink. */
  before_mm2: number;
  outer_mm2: number;
  /** Depth cut from the rear and width cut from one side (multiples of 50 mm). */
  cut_depth_mm: number;
  cut_width_mm: number;
  cut_side: 'left' | 'right' | null;
  /** True when the frame is still over the cap (a further cut would break it in two or below
   * the smallest depth and width): the caller returns `rule_cap`. */
  over: boolean;
}

const CUT_STEP = 50;

/** BF-051: what a regenerate run changes about the frame (both absent: unchanged output). */
export interface FrameOverride {
  /** The current plan's outer walls' centre line, in world (sheet) mm, to keep as the frame. */
  outline?: readonly Point[] | null;
  /** Apply `capMm2` without a site too (the `lower_cost` preference's footprint cap). */
  capWithoutSite?: boolean;
}

/** BF-051: the cap a run uses: the plot's own (when it limits) and the caller's, the smaller. */
export function combinedCap(plotCap: number | null, callerCap: number | null | undefined) {
  if (callerCap === undefined || callerCap === null) return plotCap;
  return plotCap === null ? callerCap : Math.min(plotCap, callerCap);
}

/** BF-051: a ring wound as the frame's own rectangle (positive shoelace area on the sheet), from
 * its top-left corner, so a kept outline reads like a frame made from the plot. */
export function normaliseRing(ring: readonly Point[]): Point[] {
  if (ring.length < 3) return [...ring];
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    twice += a.x * b.y - b.x * a.y;
  }
  const r = twice < 0 ? [...ring].reverse() : [...ring];
  let start = 0;
  r.forEach((p, i) => {
    const s = r[start]!;
    if (p.y < s.y || (p.y === s.y && p.x < s.x)) start = i;
  });
  return [...r.slice(start), ...r.slice(0, start)];
}

export const KEPT_OUTLINE_UNUSABLE =
  'The outside walls you asked to keep do not close into one outline Tatva can lay rooms in.';
export const KEPT_OUTLINE_OVER_CAP =
  'The outside walls you asked to keep are larger than the plot rules allow.';

/** The outer face area of a frame (its outer walls' centre line moved out by half an outer wall),
 * as `planFootprint` measures a closed plan. */
export function frameOuterArea(poly: readonly Point[]): number {
  if (poly.length < 3) return 0;
  const half = EXTERIOR_WALL_MM / 2;
  const out = offsetRing(
    poly,
    poly.map(() => half),
    ringArea(poly) > 0 ? 'right' : 'left',
  );
  return Math.abs(ringArea(out));
}

/**
 * The least frame depth the strategies need (D-BF-0420): strategy A's bands at their smallest,
 * front (public rooms) + middle (service rooms) + one passage + back (private rooms). Each band is
 * at least the layout search's minimum (3 m, the middle 1.8 m) and at least the widest room
 * minimum in it, from the programme.
 */
export function minFrameDepth(p: Programme): number {
  const widest = (zone: ProgrammeRoom['zone'], base: number) =>
    p.rooms
      .filter((r) => r.zone === zone && !r.attachedTo && r.key !== 'parking')
      .reduce(
        (m, r) =>
          Math.max(m, p.bathOf.has(r.id) ? Math.max(r.min_width_mm, 3_000) : r.min_width_mm),
        base,
      );
  return widest('public', 3_000) + widest('service', 1_800) + PASSAGE_MM + widest('private', 3_000);
}

/** The least frame width (D-BF-0420): the widest room minimum beside one passage. */
export function minFrameWidth(p: Programme): number {
  // BF-044: the porch's road-side width is checked on its own (the frontage precheck).
  return (
    p.rooms
      .filter((r) => r.key !== 'parking')
      .reduce((m, r) => Math.max(m, r.min_width_mm), 3_000) + PASSAGE_MM
  );
}

/**
 * Shrinks a local frame polygon (entrance at y = 0) to at most `capMm2` of outer area
 * (D-BF-0420): cut from the rear (y = D towards the entrance) in 50 mm steps down to `minDepth`,
 * then narrow from the side without a road (both or neither: the right) in 50 mm steps down to
 * `minWidth`. The entrance edge stays on y = 0, the result stays one piece, and it never grows.
 * A cut that would split the frame stops at the last single-piece cut.
 */
export function shrinkFrame(
  poly: readonly Point[],
  capMm2: number,
  minDepth: number,
  minWidth: number,
  roadLeft: boolean,
  roadRight: boolean,
): { poly: Point[]; cap: FrameCap } {
  const b0 = bbox(poly);
  const W = b0.x1 - b0.x0;
  const D = b0.y1 - b0.y0;
  const before = frameOuterArea(poly);
  let best: Point[] = [...poly];
  let area = before;
  let cutD = 0;
  for (let k = 1; area > capMm2 && D - k * CUT_STEP >= minDepth; k++) {
    const p = clipToRect(poly, { x0: b0.x0, x1: b0.x1, y0: b0.y0, y1: b0.y1 - k * CUT_STEP });
    if (p.length < 3 || !isSinglePiece(p)) break;
    best = p;
    area = frameOuterArea(p);
    cutD = k * CUT_STEP;
  }
  const side: 'left' | 'right' = roadRight && !roadLeft ? 'left' : 'right';
  let cutW = 0;
  if (area > capMm2) {
    const base = best;
    const b = bbox(base);
    for (let k = 1; area > capMm2 && W - k * CUT_STEP >= minWidth; k++) {
      const r =
        side === 'right'
          ? { x0: b.x0, x1: b.x1 - k * CUT_STEP, y0: b.y0, y1: b.y1 }
          : { x0: b.x0 + k * CUT_STEP, x1: b.x1, y0: b.y0, y1: b.y1 };
      const p = clipToRect(base, r);
      if (p.length < 3 || !isSinglePiece(p)) break;
      best = p;
      area = frameOuterArea(p);
      cutW = k * CUT_STEP;
    }
  }
  return {
    poly: best,
    cap: {
      cap_mm2: capMm2,
      before_mm2: before,
      outer_mm2: area,
      cut_depth_mm: cutD,
      cut_width_mm: cutW,
      cut_side: cutW ? side : null,
      over: area > capMm2,
    },
  };
}

const QUARTER_UP: Point[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

/** World to local turn for each quarter (the entrance direction goes to the top). */
function turn(q: Quarter, p: Point): Point {
  switch (q) {
    case 0:
      return { x: p.x, y: p.y };
    case 1:
      return { x: p.y, y: -p.x };
    case 2:
      return { x: -p.x, y: -p.y };
    default:
      return { x: -p.y, y: p.x };
  }
}

function unturn(q: Quarter, p: Point): Point {
  switch (q) {
    case 0:
      return { x: p.x, y: p.y };
    case 1:
      return { x: -p.y, y: p.x };
    case 2:
      return { x: -p.x, y: -p.y };
    default:
      return { x: p.y, y: -p.x };
  }
}

export function toLocal(f: Pick<Frame, 'quarter' | 'dx' | 'dy'>, p: Point): Point {
  const t = turn(f.quarter, p);
  return { x: t.x + f.dx, y: t.y + f.dy };
}

export function toWorld(f: Pick<Frame, 'quarter' | 'dx' | 'dy'>, p: Point): Point {
  const t = unturn(f.quarter, { x: p.x - f.dx, y: p.y - f.dy });
  return { x: t.x + 0, y: t.y + 0 };
}

/** Sheet vector of each compass direction given which way the top faces (as `compassZone`). */
function compassVector(top: Facing, dir: Facing): Point {
  const north: Record<Facing, Point> = {
    north: { x: 0, y: -1 },
    east: { x: -1, y: 0 },
    south: { x: 0, y: 1 },
    west: { x: 1, y: 0 },
  };
  const n = north[top];
  const e = { x: -n.y, y: n.x };
  switch (dir) {
    case 'north':
      return n;
    case 'east':
      return e;
    case 'south':
      return { x: -n.x, y: -n.y };
    default:
      return { x: -e.x, y: -e.y };
  }
}

/** The top-of-sheet facing that makes the entrance side (outward `entranceWorld`) face `facing`. */
export function topFacingFor(facing: Facing | null, entranceWorld: Point): Facing | null {
  if (!facing) return null;
  for (const top of ['north', 'east', 'south', 'west'] as Facing[]) {
    const v = compassVector(top, facing);
    if (v.x === entranceWorld.x && v.y === entranceWorld.y) return top;
  }
  return null;
}

/**
 * The frame for a brief with no site (v1's convention: outer walls on the plot's edges) or with a
 * site's buildable envelope (outer walls' outer faces on the envelope: the centre line is the
 * envelope moved in by half an outer wall).
 *
 * BF-042: with a site and `capMm2` (the allowed footprint from `allowedFootprint`), a frame whose
 * outer area is over the cap is shrunk by `shrinkFrame` (D-BF-0420); `minDepthMm` defaults to
 * `minFrameDepth` of the brief's programme. Without a site the cap is ignored, so no-site output
 * is unchanged.
 */
export function makeFrame(
  brief: PlanBrief,
  site: PlanSite | null,
  envelope: Extract<SiteEnvelope, { ok: true }> | null,
  capMm2?: number | null,
  minDepthMm?: number,
  override: FrameOverride = {},
): Frame | { error: string } {
  let world: Point[];
  let up = QUARTER_UP[0]!;
  let fromSite = false;
  if (!site || !envelope) {
    const W = Math.round(brief.plot_width_mm / 50) * 50;
    const D = Math.round(brief.plot_depth_mm / 50) * 50;
    world = [
      { x: 0, y: 0 },
      { x: W, y: 0 },
      { x: W, y: D },
      { x: 0, y: D },
    ];
  } else {
    const half = EXTERIOR_WALL_MM / 2;
    const inset = offsetRing(
      envelope.polygon,
      envelope.polygon.map(() => half),
      'left',
    ).map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    world = tidy(inset);
    if (world.length < 3 || !isSinglePiece(world) || polyArea(world) < 4_000_000)
      return { error: 'The buildable area is too small or too narrow for outer walls.' };
    const edges = classifyEdges(site);
    const idx = site.entrance_edge ?? edges.find((e) => e.main_road)?.edge_index ?? null;
    if (idx !== null) {
      fromSite = true;
      const a = site.plot[idx]!;
      const b = site.plot[(idx + 1) % site.plot.length]!;
      const d = unit({ x: b.x_mm - a.x_mm, y: b.y_mm - a.y_mm });
      const out = { x: d.y, y: -d.x };
      let best = 0;
      QUARTER_UP.forEach((u, i) => {
        if (
          u.x * out.x + u.y * out.y >
          QUARTER_UP[best]!.x * out.x + QUARTER_UP[best]!.y * out.y + 1e-9
        )
          best = i;
      });
      up = QUARTER_UP[best]!;
    }
  }
  // BF-051: the outer walls to keep (an `outer_walls` lock). The entrance side still comes from
  // the site; the outline is never shrunk, so one over the cap is refused (it must still pass it).
  const kept = override.outline && override.outline.length >= 3;
  if (kept) {
    world = normaliseRing(
      tidy(override.outline!.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))),
    );
    if (world.length < 3 || !isSinglePiece(world) || polyArea(world) < 4_000_000)
      return { error: KEPT_OUTLINE_UNUSABLE };
    if (capMm2 !== undefined && capMm2 !== null && frameOuterArea(world) > capMm2)
      return { error: KEPT_OUTLINE_OVER_CAP };
  }
  const quarter = QUARTER_UP.indexOf(up) as Quarter;
  const turned = world.map((p) => turn(quarter, p));
  const b = bbox(turned);
  const frame = { quarter, dx: -b.x0, dy: -b.y0 };
  let poly = turned.map((p) => ({ x: p.x + frame.dx, y: p.y + frame.dy }));
  let W = b.x1 - b.x0;
  let D = b.y1 - b.y0;
  let cap: FrameCap | null = null;
  if (
    !kept &&
    ((site && envelope) || override.capWithoutSite) &&
    capMm2 !== undefined &&
    capMm2 !== null &&
    frameOuterArea(poly) > capMm2
  ) {
    // Road sides in the local frame (entrance at the top).
    let roadLeft = false;
    let roadRight = false;
    for (const r of site?.road_edges ?? []) {
      if (!site) break;
      const a = site.plot[r.edge_index]!;
      const c = site.plot[(r.edge_index + 1) % site.plot.length]!;
      const d = unit({ x: c.x_mm - a.x_mm, y: c.y_mm - a.y_mm });
      const o = turn(quarter, { x: d.y, y: -d.x });
      if (o.x < -0.7) roadLeft = true;
      if (o.x > 0.7) roadRight = true;
    }
    const prog = buildProgramme(brief);
    const s = shrinkFrame(
      poly,
      capMm2,
      minDepthMm ?? minFrameDepth(prog),
      minFrameWidth(prog),
      roadLeft,
      roadRight,
    );
    cap = s.cap;
    const nb = bbox(s.poly);
    // Keep the local origin at the top left (the entrance edge stays on y = 0).
    frame.dx -= nb.x0;
    frame.dy -= nb.y0;
    poly = s.poly.map((p) => ({ x: p.x - nb.x0, y: p.y - nb.y0 }));
    W = nb.x1 - nb.x0;
    D = nb.y1 - nb.y0;
  }
  return {
    poly,
    W,
    D,
    ...frame,
    entranceWorld: up,
    topFacing: topFacingFor(brief.facing, up),
    entranceFromSite: fromSite,
    ...(cap ? { cap } : {}),
  };
}

export type StrategyKey = 'A' | 'B' | 'C';

export interface StrategySpec {
  key: StrategyKey;
  title: string;
  description: string;
}

export const V2_STRATEGIES: readonly StrategySpec[] = [
  {
    key: 'A',
    title: 'Living at the entrance',
    description:
      'Living and dining at the entrance, kitchen and services in the middle, bedrooms at the back off one passage.',
  },
  {
    key: 'B',
    title: 'Kitchen beside living',
    description:
      'Living, dining and kitchen together at the entrance; bedrooms and bathrooms behind one passage.',
  },
  {
    key: 'C',
    title: 'Side corridor',
    description:
      'Shared rooms across the entrance, then a corridor from front to back with rooms off it.',
  },
];

export interface Zoned {
  front: ProgrammeRoom[];
  middle: ProgrammeRoom[];
  back: ProgrammeRoom[];
}

/** Rooms per band for a strategy (attached bathrooms travel with their bedroom). */
export function zoneRooms(p: Programme, s: StrategyKey): Zoned {
  // BF-044: the car porch is a fixed cell, never in a band.
  const free = p.rooms.filter((r) => !r.attachedTo && r.key !== 'parking');
  const front: ProgrammeRoom[] = [];
  const middle: ProgrammeRoom[] = [];
  const back: ProgrammeRoom[] = [];
  // BF-044 (D-BF-0442): an elders' bedroom without its own bathroom takes the first common
  // bathroom into the bedroom band, so the two can share a wall.
  const eldersBath =
    s === 'A' && p.rooms.some((r) => r.elders && !p.bathOf.has(r.id))
      ? (free.find((r) => r.key === 'bath_common')?.id ?? null)
      : null;
  for (const r of free) {
    if (r.zone === 'public') front.push(r);
    else if (r.zone === 'private' || r.id === eldersBath) back.push(r);
    else if (s === 'A') middle.push(r);
    else if (r.key === 'kitchen' || (r.key === 'utility' && s === 'B')) front.push(r);
    else back.push(r);
  }
  return { front, middle, back };
}
