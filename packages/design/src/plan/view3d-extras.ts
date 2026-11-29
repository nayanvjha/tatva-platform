import type { MeasurementState, PlanCamera, PlanScene } from '@tatva/contracts';
import { cityGeo } from '../solar/geo';
import { sunPosition } from '../solar/position';
import type { Point } from '../geometry';
import type { PlanAnalysis, WallGeom } from './analyse';
import { outerExtentsOf } from './dimensions';
import { stateOfSource } from './model';
import { resolveNorth } from './vastu/north';

/**
 * G-22: the 3D extras Plan Studio draws from the same plan as 2D. Pure and deterministic, so the web
 * view only extrudes what these return and tests read the numbers directly.
 *
 * - Ceilings: one slab per closed room at its own `ceiling_height_mm` (G-22, optional on `PlanRoom`)
 *   or the plan's clear height. A ceiling lower than a door head is a check, not a refusal.
 * - Door leaves: hinged doors as a thin leaf standing open at 60 degrees on the side they open into.
 * - Sun: the direction of sunlight at an hour of a day for the plan's city (or central India, said
 *   plainly), turned by the plan's north. No north: the sheet top is taken as north and it says so.
 * - Running dimensions: one line along each wall and the overall width and depth of the floor.
 */

export interface Slab {
  id: string;
  polygon: Point[];
  z0: number;
  z1: number;
}

/** Ceiling slab thickness in millimetres: a drawing convention, not a structural size. */
export const CEILING_SLAB_MM = 120;

export function roomCeilingHeight(
  plan: Pick<PlanScene, 'wall_height' | 'rooms'>,
  roomId: string,
): number {
  return plan.rooms.find((x) => x.id === roomId)?.ceiling_height_mm ?? plan.wall_height.value_mm;
}

export function ceilingSlabs(
  plan: Pick<PlanScene, 'wall_height' | 'rooms'>,
  an: Pick<PlanAnalysis, 'rooms'>,
): Slab[] {
  return an.rooms
    .filter((r) => r.polygon && r.polygon.length >= 3)
    .map((r) => {
      const h = roomCeilingHeight(plan, r.room.id);
      return { id: `ceiling:${r.room.id}`, polygon: r.polygon!, z0: h, z1: h + CEILING_SLAB_MM };
    });
}

/** Rooms whose ceiling sits below the head of a door in them (a check for the checks list). */
export function lowCeilingDoors(
  plan: PlanScene,
  an: Pick<PlanAnalysis, 'openings'>,
): { room_id: string; opening_id: string }[] {
  const out: { room_id: string; opening_id: string }[] = [];
  for (const o of an.openings) {
    const head = o.opening.sill_mm + o.opening.height_mm;
    for (const side of o.sides) {
      if (side && roomCeilingHeight(plan, side) < head)
        out.push({ room_id: side, opening_id: o.opening.id });
    }
  }
  return out;
}

export const DOOR_LEAF_MM = 40;
export const DOOR_OPEN_DEG = 60;

/** Hinged doors as open leaves (sliding doors and plain openings have none). */
export function doorLeafSlabs(an: Pick<PlanAnalysis, 'openings'>): Slab[] {
  const out: Slab[] = [];
  for (const o of an.openings) {
    const op = o.opening;
    if (op.kind !== 'door' || (op.swing !== 'left' && op.swing !== 'right') || !o.wall || !o.centre)
      continue;
    const d = o.wall.dir;
    const half = op.width_mm / 2;
    // The hinge is at the left or right jamb (seen from a to b); the leaf turns into `side`.
    const s = op.swing === 'left' ? -1 : 1;
    const hinge = { x: o.centre.x + d.x * half * s, y: o.centre.y + d.y * half * s };
    const back = { x: -d.x * s, y: -d.y * s };
    const normal = { x: -d.y * op.side, y: d.x * op.side };
    const a = (DOOR_OPEN_DEG * Math.PI) / 180;
    const along = {
      x: back.x * Math.cos(a) + normal.x * Math.sin(a),
      y: back.y * Math.cos(a) + normal.y * Math.sin(a),
    };
    const across = { x: -along.y * (DOOR_LEAF_MM / 2), y: along.x * (DOOR_LEAF_MM / 2) };
    const tip = { x: hinge.x + along.x * op.width_mm, y: hinge.y + along.y * op.width_mm };
    out.push({
      id: `leaf:${op.id}`,
      polygon: [
        { x: hinge.x - across.x, y: hinge.y - across.y },
        { x: tip.x - across.x, y: tip.y - across.y },
        { x: tip.x + across.x, y: tip.y + across.y },
        { x: hinge.x + across.x, y: hinge.y + across.y },
      ],
      z0: op.sill_mm,
      z1: op.sill_mm + op.height_mm - 10,
    });
  }
  return out;
}

/** Central India, used when the plan has no known city (said in the sun note). */
export const INDIA_CENTRE = { city: 'central India', lat: 20.59, lon: 78.96 };

export interface SunAt {
  /** Unit vector towards the sun in the 3D view: x is the sheet's x, y is up, z is the sheet's y. */
  dir: { x: number; y: number; z: number };
  altitude_deg: number;
  /** The sun is below the horizon at this hour. */
  night: boolean;
  /** One plain sentence: where and when, and what was assumed. */
  note: string;
}

/**
 * The sun at `hour` (local Indian time, 0 to 24) on `date` (its calendar day is used) for the plan.
 * India keeps one time zone, UTC+5:30, all year.
 */
export function sunAt(
  plan: Pick<PlanScene, 'north' | 'facing'>,
  hour: number,
  date: Date,
  city?: string | null,
): SunAt {
  const geo = cityGeo(city ?? null) ?? INDIA_CENTRE;
  const north = resolveNorth(plan);
  const bearing = north?.bearing_deg ?? 0;
  const h = Math.max(0, Math.min(24, hour));
  const utc = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0) +
      (h - 5.5) * 3_600_000,
  );
  const pos = sunPosition(geo.lat, geo.lon, utc);
  // Sheet angle clockwise from the sheet's top: north's bearing on the sheet plus the sun's azimuth.
  const t = ((bearing + pos.azimuthDeg) * Math.PI) / 180;
  const alt = (pos.altitudeDeg * Math.PI) / 180;
  const dir = { x: Math.cos(alt) * Math.sin(t), y: Math.sin(alt), z: -Math.cos(alt) * Math.cos(t) };
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  const when = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  const parts = [`Sun at ${when} in ${geo.city}.`];
  if (!north) parts.push('North is not set, so the top of the plan is taken as north.');
  if (pos.altitudeDeg <= 0) parts.push('The sun is below the horizon.');
  return {
    dir,
    altitude_deg: Math.round(pos.altitudeDeg * 10) / 10,
    night: pos.altitudeDeg <= 0,
    note: parts.join(' '),
  };
}

export interface RunningDim {
  a: Point;
  b: Point;
  /** Offset of the dimension line from the measured line, in millimetres (positive left of a to b). */
  offset: number;
  value_mm: number;
  kind: 'wall' | 'overall';
  /** The wall measured (wall lines only), so an export can mark an estimated length. */
  wall_id?: string;
}

/** One line per wall (its centre-line length, which equals the typed length), and the floor's
 * overall width and depth over the outer wall faces (W1.04: `outerExtents`, the same rule as the
 * PDF sheets and the SVG). */
export function runningDimensions(an: PlanAnalysis, offsetMm = 600): RunningDim[] {
  const out: RunningDim[] = [];
  for (const w of an.walls.values()) {
    if (w.length_mm < 300) continue;
    out.push({
      a: w.a,
      b: w.b,
      offset: w.wall.thickness_mm / 2 + 150,
      value_mm: Math.round(w.length_mm),
      kind: 'wall',
      wall_id: w.wall.id,
    });
  }
  const e = out.length ? outerExtentsOf(an) : null;
  if (e) {
    const [x0, x1, y0, y1] = [e.minX, e.maxX, e.minY, e.maxY];
    out.push({
      a: { x: x0, y: y0 },
      b: { x: x1, y: y0 },
      offset: offsetMm * 2,
      value_mm: e.width_mm,
      kind: 'overall',
    });
    out.push({
      a: { x: x0, y: y1 },
      b: { x: x0, y: y0 },
      offset: offsetMm * 2,
      value_mm: e.depth_mm,
      kind: 'overall',
    });
  }
  return out;
}

/** A running dimension with its drawn line: `offset` to the left of a to b, in plan coordinates. */
export interface RunningDimLine extends RunningDim {
  la: Point;
  lb: Point;
}

/** The lines `runningDimensions` describes, placed (the 2D canvas and the DXF export draw these). */
export function runningDimensionLines(
  an: PlanAnalysis,
  offsetMm = 600,
): RunningDimLine[] {
  return runningDimensions(an, offsetMm).map((d) => {
    const L = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) || 1;
    const n = { x: -(d.b.y - d.a.y) / L, y: (d.b.x - d.a.x) / L };
    return {
      ...d,
      la: { x: d.a.x + n.x * d.offset, y: d.a.y + n.y * d.offset },
      lb: { x: d.b.x + n.x * d.offset, y: d.b.y + n.y * d.offset },
    };
  });
}

/**
 * G-22 tape measure extras: the clear distance between two parallel walls (face to face), and the
 * area of a shape drawn with the tape. Nothing in the plan changes.
 */

/** How far outside a wall's face a picked point may sit and still pick that wall (a drawing choice). */
export const WALL_PICK_MM = 50;
/** Walls within this angle of each other count as parallel (a drawing choice). */
export const PARALLEL_TOL_DEG = 1;

/** The wall whose band (centre line plus or minus half its thickness) holds `p`, nearest first. */
export function wallUnderPoint(
  an: Pick<PlanAnalysis, 'walls'>,
  p: Point,
  pickMm = WALL_PICK_MM,
): WallGeom | null {
  let best: { g: WallGeom; d: number } | null = null;
  for (const g of an.walls.values()) {
    if (g.length_mm <= 0) continue;
    const t = (p.x - g.a.x) * g.dir.x + (p.y - g.a.y) * g.dir.y;
    if (t < -pickMm || t > g.length_mm + pickMm) continue;
    const d = Math.abs(-g.dir.y * (p.x - g.a.x) + g.dir.x * (p.y - g.a.y));
    if (d > g.wall.thickness_mm / 2 + pickMm) continue;
    if (!best || d < best.d) best = { g, d };
  }
  return best?.g ?? null;
}

export type WallClear =
  | {
      ok: true;
      clear_mm: number;
      centre_mm: number;
      a: Point;
      b: Point;
      wall_ids: [string, string];
    }
  | { ok: false; reason: 'no_wall' | 'same_wall' | 'not_parallel' | 'no_overlap' | 'touching' };

export const WALL_CLEAR_WORDS: Record<Exclude<WallClear, { ok: true }>['reason'], string> = {
  no_wall: 'Click on a wall at each end to measure between two walls.',
  same_wall: 'Both points are on the same wall. Click on a second wall.',
  not_parallel: 'These two walls are not parallel, so there is no single clear distance.',
  no_overlap: 'These walls do not face each other. Pick two walls that run side by side.',
  touching: 'These walls touch, so there is no clear space between them.',
};

/**
 * The clear distance between the facing faces of the walls under `p` and `q`: the centre lines'
 * distance less half of each wall's thickness. `a` and `b` are the two face points square across
 * from the middle of the walls' shared run.
 */
export function clearBetweenWalls(an: Pick<PlanAnalysis, 'walls'>, p: Point, q: Point): WallClear {
  const ga = wallUnderPoint(an, p);
  const gb = wallUnderPoint(an, q);
  if (!ga || !gb) return { ok: false, reason: 'no_wall' };
  if (ga.wall.id === gb.wall.id) return { ok: false, reason: 'same_wall' };
  const cross = ga.dir.x * gb.dir.y - ga.dir.y * gb.dir.x;
  if (Math.abs(cross) > Math.sin((PARALLEL_TOL_DEG * Math.PI) / 180))
    return { ok: false, reason: 'not_parallel' };
  const n = { x: -ga.dir.y, y: ga.dir.x };
  const along = (v: Point) => (v.x - ga.a.x) * ga.dir.x + (v.y - ga.a.y) * ga.dir.y;
  const tb = [along(gb.a), along(gb.b)];
  const t0 = Math.max(0, Math.min(...tb));
  const t1 = Math.min(ga.length_mm, Math.max(...tb));
  if (t1 - t0 <= 0) return { ok: false, reason: 'no_overlap' };
  const signed = (gb.a.x - ga.a.x) * n.x + (gb.a.y - ga.a.y) * n.y;
  const centre = Math.abs(signed);
  const clear = centre - ga.wall.thickness_mm / 2 - gb.wall.thickness_mm / 2;
  if (clear <= 0) return { ok: false, reason: 'touching' };
  const side = Math.sign(signed) || 1;
  const t = (t0 + t1) / 2;
  const mid = { x: ga.a.x + ga.dir.x * t, y: ga.a.y + ga.dir.y * t };
  const fa = (ga.wall.thickness_mm / 2) * side;
  const fb = (centre - gb.wall.thickness_mm / 2) * side;
  return {
    ok: true,
    clear_mm: Math.round(clear),
    centre_mm: Math.round(centre),
    a: { x: mid.x + n.x * fa, y: mid.y + n.y * fa },
    b: { x: mid.x + n.x * fb, y: mid.y + n.y * fb },
    wall_ids: [ga.wall.id, gb.wall.id],
  };
}

/** A shape drawn with the tape closes on itself when its last point is this near the first. */
export const SHAPE_CLOSE_MM = 50;

/**
 * The area of the shape the tape's points draw, in square millimetres, closed back to the first
 * point. Null for fewer than three corners or a shape with no area. A shape that crosses itself
 * gives its net (shoelace) area.
 */
export function shapeAreaMm2(points: readonly Point[]): number | null {
  const pts = [...points];
  if (pts.length >= 2) {
    const f = pts[0]!;
    const l = pts[pts.length - 1]!;
    if (Math.hypot(l.x - f.x, l.y - f.y) <= SHAPE_CLOSE_MM) pts.pop();
  }
  if (pts.length < 3) return null;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  const area = Math.abs(s / 2);
  return area > 0 ? Math.round(area) : null;
}

/** The weakest measurement state of the walls (estimated, calibrated, site verified): how sure a
 * length measured on this plan can be. A plan with no walls reads estimated. */
export function weakestWallState(an: Pick<PlanAnalysis, 'walls'>): MeasurementState {
  const order: MeasurementState[] = ['estimated', 'calibrated', 'site_verified'];
  let k = order.length - 1;
  let any = false;
  for (const g of an.walls.values()) {
    any = true;
    k = Math.min(k, order.indexOf(stateOfSource(g.wall.length.source)));
  }
  return any ? order[k]! : 'estimated';
}

/** The saved views of a plan (G-22; optional on `PlanScene`), oldest first. */
export function planCameras(plan: PlanScene): PlanCamera[] {
  return plan.cameras ?? [];
}

/** A plan with one more saved view (names are unique; the oldest is dropped past the limit). */
export function withCamera(plan: PlanScene, cam: PlanCamera, limit = 20): PlanScene {
  const rest = planCameras(plan).filter((c) => c.name !== cam.name);
  return { ...plan, cameras: [...rest, cam].slice(-limit) };
}

export function withoutCamera(plan: PlanScene, name: string): PlanScene {
  return { ...plan, cameras: planCameras(plan).filter((c) => c.name !== name) };
}
