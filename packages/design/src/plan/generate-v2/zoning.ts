import type { Facing, PlanBrief, PlanSite } from '@tatva/contracts';
import type { Point } from '../../geometry';
import { EXTERIOR_WALL_MM } from '../model';
import { offsetRing, unit } from '../offset';
import { classifyEdges, type SiteEnvelope } from '../site';
import { bbox, isSinglePiece, polyArea, tidy } from './geom';
import type { Programme, ProgrammeRoom } from './programme';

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
 */
export function makeFrame(
  brief: PlanBrief,
  site: PlanSite | null,
  envelope: Extract<SiteEnvelope, { ok: true }> | null,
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
  const quarter = QUARTER_UP.indexOf(up) as Quarter;
  const turned = world.map((p) => turn(quarter, p));
  const b = bbox(turned);
  const frame = { quarter, dx: -b.x0, dy: -b.y0 };
  const poly = turned.map((p) => ({ x: p.x + frame.dx, y: p.y + frame.dy }));
  return {
    poly,
    W: b.x1 - b.x0,
    D: b.y1 - b.y0,
    ...frame,
    entranceWorld: up,
    topFacing: topFacingFor(brief.facing, up),
    entranceFromSite: fromSite,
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
  const free = p.rooms.filter((r) => !r.attachedTo);
  const front: ProgrammeRoom[] = [];
  const middle: ProgrammeRoom[] = [];
  const back: ProgrammeRoom[] = [];
  for (const r of free) {
    if (r.zone === 'public') front.push(r);
    else if (r.zone === 'private') back.push(r);
    else if (s === 'A') middle.push(r);
    else if (r.key === 'kitchen' || (r.key === 'utility' && s === 'B')) front.push(r);
    else back.push(r);
  }
  return { front, middle, back };
}
