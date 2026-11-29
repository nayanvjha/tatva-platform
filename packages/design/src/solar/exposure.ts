/**
 * SI-001 (D-SI-01): a deterministic per-room sun estimate. For each room it finds the compass
 * facing of its exterior walls (and, where modelled, its window openings), then samples the sun's
 * position across a day and a season and estimates how many hours of direct sun the room gets and
 * whether it is at risk of overheating.
 *
 * Everything here is an ESTIMATE from a geometric model, never a measured figure (strict rule 17).
 * Each output carries its method, the basis it used and a confidence, following the blueprint's
 * explainability contract. Self-shading beyond the room's own walls (a neighbour's wall, a tree,
 * the next building) is out of scope for SI-001; openings are used only when they are already
 * modelled, otherwise the exterior wall facings stand in and the basis says so.
 */

import type { PlanScene } from '@tatva/contracts';
import { analysePlan } from '../plan/analyse';
import { centroid } from '../plan/generate-v2/geom';
import { levelView } from '../plan/model';
import { northAxes } from '../plan/vastu/north';
import { sunPosition } from './position';

/** A sun ray only lights a room when the sun is at least this far above the horizon. */
export const MIN_SUN_ALTITUDE_DEG = 5;
/** India Standard Time is UTC+5:30 everywhere; there is no daylight saving. */
export const IST_OFFSET_MINUTES = 330;

export type SolarMethod = 'estimated';
export type SolarBasis = 'window_facings' | 'exterior_wall_facings' | 'no_exterior_wall';
export type SolarConfidence = 'low' | 'medium';
export type HeatExposure = 'low' | 'moderate' | 'high';

/** One exterior facing of a room: its compass direction, how much wall faces that way, and whether
 * a window opens there. */
export interface RoomFacing {
  /** Clockwise from true north, degrees (0 N, 90 E, 180 S, 270 W). */
  azimuthDeg: number;
  /** Compass word for the facing (N, NE, E, ...). */
  compass: string;
  /** Length of exterior wall facing this way, in mm. */
  length_mm: number;
  /** True when at least one window opening sits on this exterior wall. */
  hasWindow: boolean;
}

/** The per-room sun estimate. Every number is `estimated`. */
export interface RoomSolarEstimate {
  roomId: string;
  roomName: string;
  levelId: string;
  method: SolarMethod;
  basis: SolarBasis;
  confidence: SolarConfidence;
  facings: RoomFacing[];
  /** Estimated hours of direct sun on each sampled date, keyed by the date label. */
  directSunHoursByDate: Record<string, number>;
  /** The mean of the sampled dates (estimated hours of direct sun on a typical day). */
  directSunHoursEstimate: number;
  /** Estimated hours of direct sun on the summer date (overheating risk is read from this). */
  summerDirectSunHours: number;
  /** Estimated hours of direct sun on the winter date (winter warmth and light). */
  winterDirectSunHours: number;
  heatExposure: HeatExposure;
  /** One plain sentence a homeowner can read. */
  reason: string;
}

/** A calendar date in India (IST) to sample, with a plain label and a season tag. */
export interface SampleDate {
  label: string;
  year: number;
  /** 1 to 12. */
  month: number;
  /** 1 to 31. */
  day: number;
  season: 'summer' | 'equinox' | 'winter';
}

export interface SampleConfig {
  dates: readonly SampleDate[];
  /** First IST hour sampled (inclusive). */
  startHour: number;
  /** Last IST hour sampled (inclusive). */
  endHour: number;
  /** Minutes between samples. */
  stepMinutes: number;
}

/**
 * The default sampling: the summer solstice, an equinox and the winter solstice of a reference year,
 * each sampled every half hour through the daylight part of the day (IST). The reference year is
 * fixed so the estimate is deterministic; the sun's path repeats within a few minutes year to year.
 */
export const DEFAULT_SAMPLES: SampleConfig = {
  dates: [
    { label: 'Summer (21 Jun)', year: 2025, month: 6, day: 21, season: 'summer' },
    { label: 'Equinox (21 Mar)', year: 2025, month: 3, day: 21, season: 'equinox' },
    { label: 'Winter (21 Dec)', year: 2025, month: 12, day: 21, season: 'winter' },
  ],
  startHour: 6,
  endHour: 18,
  stepMinutes: 30,
};

const COMPASS_16 = [
  'N',
  'NNE',
  'NE',
  'ENE',
  'E',
  'ESE',
  'SE',
  'SSE',
  'S',
  'SSW',
  'SW',
  'WSW',
  'W',
  'WNW',
  'NW',
  'NNW',
] as const;

export const compassOf = (azimuthDeg: number): string =>
  COMPASS_16[Math.round(mod360(azimuthDeg) / 22.5) % 16]!;

/** Smallest unsigned angle between two bearings, 0 to 180 degrees. */
const angleBetween = (a: number, b: number): number => {
  const d = Math.abs(mod360(a) - mod360(b)) % 360;
  return d > 180 ? 360 - d : d;
};

/** A UTC instant for an IST wall-clock time on a sampled date. */
export function istToUtc(date: SampleDate, hour: number, minute: number): Date {
  return new Date(
    Date.UTC(date.year, date.month - 1, date.day, hour, minute) - IST_OFFSET_MINUTES * 60_000,
  );
}

/**
 * The exterior facings of every room on a level: each exterior wall piece's outward normal turned
 * into a compass azimuth using the plan's true north, grouped into facing buckets and marked when a
 * window opens on it. Walls with no room on one side are the exterior.
 */
export function roomExteriorFacings(
  scene: PlanScene,
  levelId: string,
  northBearingDeg: number,
): Map<string, { name: string; facings: RoomFacing[] }> {
  const level = levelView(scene, levelId);
  const an = analysePlan(level, levelId);
  const axes = northAxes(northBearingDeg);
  const centres = new Map<string, { x: number; y: number }>();
  const names = new Map<string, string>();
  for (const g of an.rooms) {
    names.set(g.room.id, g.room.name);
    if (g.polygon) centres.set(g.room.id, centroid(g.polygon));
  }

  // Windows on exterior walls, by wall id (a wall with a window that faces outside).
  const exteriorWindowWalls = new Set<string>();
  for (const o of an.openings) {
    if (o.opening.kind !== 'window' || !o.wall) continue;
    const [l, r] = o.sides;
    if ((l && !r) || (!l && r)) exteriorWindowWalls.add(o.wall.wall.id);
  }

  // Accumulate exterior wall length per room per facing bucket (16-point compass).
  type Bucket = { length: number; hasWindow: boolean; az: number };
  const acc = new Map<string, Map<string, Bucket>>();
  for (const e of an.edges) {
    const [fa, fb] = e.faces;
    const ra = fa >= 0 ? an.roomOfFace.get(fa) : null;
    const rb = fb >= 0 ? an.roomOfFace.get(fb) : null;
    // Exterior piece: exactly one side is a room.
    if ((ra && rb) || (!ra && !rb)) continue;
    const room = (ra ?? rb)!;
    const len = e.t1 - e.t0;
    if (len <= 0) continue;
    // Outward normal of the piece, pointing away from the room centre (as score.ts does).
    const dx = e.q.x - e.p.x;
    const dy = e.q.y - e.p.y;
    const l = Math.hypot(dx, dy) || 1;
    const nrm = { x: dy / l, y: -dx / l };
    const c = centres.get(room) ?? { x: (e.p.x + e.q.x) / 2, y: (e.p.y + e.q.y) / 2 };
    const mid = { x: (e.p.x + e.q.x) / 2, y: (e.p.y + e.q.y) / 2 };
    const outward =
      (mid.x - c.x) * nrm.x + (mid.y - c.y) * nrm.y >= 0 ? nrm : { x: -nrm.x, y: -nrm.y };
    // Sheet normal to a compass azimuth: component along true north and true east.
    const northComp = outward.x * axes.n.x + outward.y * axes.n.y;
    const eastComp = outward.x * axes.e.x + outward.y * axes.e.y;
    const az = mod360((Math.atan2(eastComp, northComp) * 180) / Math.PI);
    const bucket = compassOf(az);
    const hasWindow = e.wall_id ? exteriorWindowWalls.has(e.wall_id) : false;
    const perRoom = acc.get(room) ?? new Map<string, Bucket>();
    const cur: Bucket = perRoom.get(bucket) ?? { length: 0, hasWindow: false, az: 0 };
    // Length-weighted mean azimuth within the bucket (buckets never span the 0/360 seam widely).
    const newLen = cur.length + len;
    cur.az = (cur.az * cur.length + az * len) / newLen;
    cur.length = newLen;
    cur.hasWindow = cur.hasWindow || hasWindow;
    perRoom.set(bucket, cur);
    acc.set(room, perRoom);
  }

  const out = new Map<string, { name: string; facings: RoomFacing[] }>();
  for (const [room, buckets] of acc) {
    const facings: RoomFacing[] = [...buckets.values()]
      .map((b) => ({
        azimuthDeg: Math.round(mod360(b.az) * 10) / 10,
        compass: compassOf(b.az),
        length_mm: Math.round(b.length),
        hasWindow: b.hasWindow,
      }))
      .sort((a, b) => b.length_mm - a.length_mm);
    out.set(room, { name: names.get(room) ?? room, facings });
  }
  // Interior rooms (no exterior wall) still get a record, so the index can say "no outside wall".
  for (const g of an.rooms) {
    if (!out.has(g.room.id)) out.set(g.room.id, { name: g.room.name, facings: [] });
  }
  return out;
}

/** Whether a facing is lit by the sun at a given position (sun above the horizon and in front). */
const facingLit = (facingAz: number, sunAz: number, sunAlt: number): boolean =>
  sunAlt >= MIN_SUN_ALTITUDE_DEG && angleBetween(facingAz, sunAz) < 90;

/**
 * The per-room sun estimate for a confirmed scene, a city (latitude and longitude) and a sampling
 * config. Deterministic: no clock, no network. When `northBearingDeg` is null (north unknown) the
 * estimate cannot be computed and an empty list is returned; the caller says north is needed.
 */
export function roomSolarEstimates(
  scene: PlanScene,
  geo: { lat: number; lon: number },
  northBearingDeg: number | null,
  config: SampleConfig = DEFAULT_SAMPLES,
): RoomSolarEstimate[] {
  if (northBearingDeg === null) return [];
  const estimates: RoomSolarEstimate[] = [];

  for (const level of scene.levels) {
    const facingsByRoom = roomExteriorFacings(scene, level.id, northBearingDeg);

    for (const [roomId, { name, facings }] of facingsByRoom) {
      const windowFacings = facings.filter((f) => f.hasWindow);
      const usable = windowFacings.length ? windowFacings : facings;
      const basis: SolarBasis =
        facings.length === 0
          ? 'no_exterior_wall'
          : windowFacings.length
            ? 'window_facings'
            : 'exterior_wall_facings';
      const confidence: SolarConfidence = basis === 'window_facings' ? 'medium' : 'low';

      const directSunHoursByDate: Record<string, number> = {};
      let summerHours = 0;
      let winterHours = 0;
      let afternoonWestSummer = false;
      let middaySouthSummer = 0;

      for (const date of config.dates) {
        let litSamples = 0;
        for (let h = config.startHour; h <= config.endHour; h++) {
          for (let min = 0; min < 60; min += config.stepMinutes) {
            if (h === config.endHour && min > 0) break;
            const when = istToUtc(date, h, min);
            const sun = sunPosition(geo.lat, geo.lon, when);
            if (sun.altitudeDeg < MIN_SUN_ALTITUDE_DEG) continue;
            const anyLit = usable.some((f) =>
              facingLit(f.azimuthDeg, sun.azimuthDeg, sun.altitudeDeg),
            );
            if (anyLit) litSamples++;
            if (date.season === 'summer' && anyLit) {
              const localHour = h + min / 60;
              const westLit = usable.some(
                (f) =>
                  angleBetween(f.azimuthDeg, 270) <= 60 &&
                  facingLit(f.azimuthDeg, sun.azimuthDeg, sun.altitudeDeg),
              );
              if (localHour >= 13 && westLit && sun.altitudeDeg > 25) afternoonWestSummer = true;
              const southLit = usable.some(
                (f) =>
                  angleBetween(f.azimuthDeg, 180) <= 45 &&
                  facingLit(f.azimuthDeg, sun.azimuthDeg, sun.altitudeDeg),
              );
              if (southLit) middaySouthSummer += config.stepMinutes / 60;
            }
          }
        }
        const stepHours = config.stepMinutes / 60;
        const hours = Math.round(litSamples * stepHours * 10) / 10;
        directSunHoursByDate[date.label] = hours;
        if (date.season === 'summer') summerHours = hours;
        if (date.season === 'winter') winterHours = hours;
      }

      const values = Object.values(directSunHoursByDate);
      const mean = values.length
        ? Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10
        : 0;

      const heatExposure: HeatExposure =
        basis === 'no_exterior_wall'
          ? 'low'
          : afternoonWestSummer
            ? 'high'
            : middaySouthSummer >= 4 || summerHours >= 7
              ? 'moderate'
              : 'low';

      estimates.push({
        roomId,
        roomName: name,
        levelId: level.id,
        method: 'estimated',
        basis,
        confidence,
        facings,
        directSunHoursByDate,
        directSunHoursEstimate: mean,
        summerDirectSunHours: summerHours,
        winterDirectSunHours: winterHours,
        heatExposure,
        reason: reasonFor(basis, facings, mean, heatExposure),
      });
    }
  }

  return estimates;
}

function reasonFor(
  basis: SolarBasis,
  facings: RoomFacing[],
  meanHours: number,
  heat: HeatExposure,
): string {
  if (basis === 'no_exterior_wall')
    return 'This room has no outside wall, so it is estimated to get no direct sun.';
  const main = facings[0]?.compass ?? 'an outside';
  const where =
    basis === 'window_facings'
      ? `Its windows face ${main}`
      : `Its outside walls face ${main} (windows are not placed yet, so the wall facing is used)`;
  const heatLine =
    heat === 'high'
      ? ', with strong afternoon sun from the west, so it may overheat in summer'
      : heat === 'moderate'
        ? ', with a fair amount of summer sun'
        : '';
  return `${where}; an estimated ${meanHours} hours of direct sun on a typical day${heatLine}.`;
}

const mod360 = (v: number) => ((v % 360) + 360) % 360;
