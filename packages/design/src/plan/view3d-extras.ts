import type { PlanCamera, PlanScene } from '@tatva/contracts';
import { cityGeo } from '../solar/geo';
import { sunPosition } from '../solar/position';
import type { Point } from '../geometry';
import type { PlanAnalysis } from './analyse';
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

export function roomCeilingHeight(plan: Pick<PlanScene, 'wall_height' | 'rooms'>, roomId: string): number {
  return plan.rooms.find((x) => x.id === roomId)?.ceiling_height_mm ?? plan.wall_height.value_mm;
}

export function ceilingSlabs(plan: Pick<PlanScene, 'wall_height' | 'rooms'>, an: Pick<PlanAnalysis, 'rooms'>): Slab[] {
  return an.rooms
    .filter((r) => r.polygon && r.polygon.length >= 3)
    .map((r) => {
      const h = roomCeilingHeight(plan, r.room.id);
      return { id: `ceiling:${r.room.id}`, polygon: r.polygon!, z0: h, z1: h + CEILING_SLAB_MM };
    });
}

/** Rooms whose ceiling sits below the head of a door in them (a check for the checks list). */
export function lowCeilingDoors(plan: PlanScene, an: Pick<PlanAnalysis, 'openings'>): { room_id: string; opening_id: string }[] {
  const out: { room_id: string; opening_id: string }[] = [];
  for (const o of an.openings) {
    const head = o.opening.sill_mm + o.opening.height_mm;
    for (const side of o.sides) {
      if (side && roomCeilingHeight(plan, side) < head) out.push({ room_id: side, opening_id: o.opening.id });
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
    if (op.kind !== 'door' || (op.swing !== 'left' && op.swing !== 'right') || !o.wall || !o.centre) continue;
    const d = o.wall.dir;
    const half = op.width_mm / 2;
    // The hinge is at the left or right jamb (seen from a to b); the leaf turns into `side`.
    const s = op.swing === 'left' ? -1 : 1;
    const hinge = { x: o.centre.x + d.x * half * s, y: o.centre.y + d.y * half * s };
    const back = { x: -d.x * s, y: -d.y * s };
    const normal = { x: -d.y * op.side, y: d.x * op.side };
    const a = (DOOR_OPEN_DEG * Math.PI) / 180;
    const along = { x: back.x * Math.cos(a) + normal.x * Math.sin(a), y: back.y * Math.cos(a) + normal.y * Math.sin(a) };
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
export function sunAt(plan: Pick<PlanScene, 'north' | 'facing'>, hour: number, date: Date, city?: string | null): SunAt {
  const geo = cityGeo(city ?? null) ?? INDIA_CENTRE;
  const north = resolveNorth(plan);
  const bearing = north?.bearing_deg ?? 0;
  const h = Math.max(0, Math.min(24, hour));
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0) + (h - 5.5) * 3_600_000);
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
  return { dir, altitude_deg: Math.round(pos.altitudeDeg * 10) / 10, night: pos.altitudeDeg <= 0, note: parts.join(' ') };
}

export interface RunningDim {
  a: Point;
  b: Point;
  /** Offset of the dimension line from the measured line, in millimetres (positive left of a to b). */
  offset: number;
  value_mm: number;
  kind: 'wall' | 'overall';
}

/** One line per wall (its centre-line length), and the floor's overall width and depth. */
export function runningDimensions(an: Pick<PlanAnalysis, 'walls'>, offsetMm = 600): RunningDim[] {
  const out: RunningDim[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (const w of an.walls.values()) {
    if (w.length_mm < 300) continue;
    out.push({ a: w.a, b: w.b, offset: w.wall.thickness_mm / 2 + 150, value_mm: Math.round(w.length_mm), kind: 'wall' });
    xs.push(w.a.x, w.b.x);
    ys.push(w.a.y, w.b.y);
  }
  if (xs.length) {
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    out.push({ a: { x: x0, y: y0 }, b: { x: x1, y: y0 }, offset: offsetMm * 2, value_mm: Math.round(x1 - x0), kind: 'overall' });
    out.push({ a: { x: x0, y: y1 }, b: { x: x0, y: y0 }, offset: offsetMm * 2, value_mm: Math.round(y1 - y0), kind: 'overall' });
  }
  return out;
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
