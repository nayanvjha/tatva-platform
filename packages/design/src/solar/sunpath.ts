/**
 * SI-007: the 24-hour sun-path time series, driven by the SI-001 solar model. Server-computed
 * (D-SI-13): the phone renders the result, the desktop allows interaction. Everything is an
 * estimate, never measured. Pure and deterministic; no network.
 */

import type { PlanScene } from '@tatva/contracts';
import { roomExteriorFacings, istToUtc, MIN_SUN_ALTITUDE_DEG, type SampleDate } from './exposure';
import { sunPosition } from './position';

export interface SunPathPoint {
  /** Local IST hour of the day (may be fractional). */
  localHour: number;
  azimuthDeg: number;
  altitudeDeg: number;
  /** True when the sun is above the working horizon (lights rooms). */
  daylight: boolean;
}

export interface SunPathConfig {
  startHour: number;
  endHour: number;
  stepMinutes: number;
}

export const DEFAULT_SUNPATH: SunPathConfig = { startHour: 5, endHour: 19, stepMinutes: 30 };

/** The sun's path across a day for a city (latitude, longitude), as a time series (IST). */
export function sunPathSeries(
  geo: { lat: number; lon: number },
  date: SampleDate,
  config: SunPathConfig = DEFAULT_SUNPATH,
): SunPathPoint[] {
  const out: SunPathPoint[] = [];
  for (let h = config.startHour; h <= config.endHour; h++) {
    for (let m = 0; m < 60; m += config.stepMinutes) {
      if (h === config.endHour && m > 0) break;
      const p = sunPosition(geo.lat, geo.lon, istToUtc(date, h, m));
      out.push({
        localHour: h + m / 60,
        azimuthDeg: Math.round(p.azimuthDeg * 10) / 10,
        altitudeDeg: Math.round(p.altitudeDeg * 10) / 10,
        daylight: p.altitudeDeg >= MIN_SUN_ALTITUDE_DEG,
      });
    }
  }
  return out;
}

const angleBetween = (a: number, b: number): number => {
  const d = Math.abs(((a % 360) + 360) % 360 - (((b % 360) + 360) % 360)) % 360;
  return d > 180 ? 360 - d : d;
};

export interface RoomSunHour {
  localHour: number;
  lit: boolean;
}

export interface RoomSunByHour {
  roomId: string;
  roomName: string;
  levelId: string;
  hours: RoomSunHour[];
}

/**
 * Per-room, per-hour direct sun across a day: a room is lit at an hour when the sun is above the
 * horizon and in front of one of the room's exterior facings (its windows, or its outside walls
 * when windows are not placed). Estimated. Requires the city and true north.
 */
export function roomSunByHour(
  scene: PlanScene,
  geo: { lat: number; lon: number },
  northBearingDeg: number,
  date: SampleDate,
  config: SunPathConfig = DEFAULT_SUNPATH,
): RoomSunByHour[] {
  const series = sunPathSeries(geo, date, config);
  const out: RoomSunByHour[] = [];
  for (const level of scene.levels) {
    const facingsByRoom = roomExteriorFacings(scene, level.id, northBearingDeg);
    for (const [roomId, { name, facings }] of facingsByRoom) {
      const windows = facings.filter((f) => f.hasWindow);
      const usable = windows.length ? windows : facings;
      out.push({
        roomId,
        roomName: name,
        levelId: level.id,
        hours: series.map((pt) => ({
          localHour: pt.localHour,
          lit:
            pt.daylight &&
            usable.some((f) => angleBetween(f.azimuthDeg, pt.azimuthDeg) < 90),
        })),
      });
    }
  }
  return out;
}
