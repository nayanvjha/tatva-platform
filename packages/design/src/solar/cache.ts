/**
 * SI-001 (D-SI-02): idempotency for the per-room solar estimate. The estimate is derived, so it is
 * stored in the scene/results JSON and recomputed; it is recomputed only when the geometry, the
 * true north, the city or the model version changes. The worker reads the stored key, computes the
 * key for the current inputs, and recomputes only when they differ. Pure: no clock, no network.
 */

import type { PlanScene } from '@tatva/contracts';
import { DEFAULT_SAMPLES, type SampleConfig } from './exposure';

/**
 * The model version. Bumped whenever the solar maths, the exposure method or the default sampling
 * changes, so a stored estimate from an older version is recomputed.
 */
export const SOLAR_MODEL_VERSION = 'si-001-solar-1';

/** A deterministic FNV-1a hash of a string, as 8 hex characters. No dependency, isomorphic. */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The geometry-relevant part of the scene: what, if changed, changes the sun estimate. */
function sceneSignature(scene: PlanScene): string {
  const nodes = [...scene.nodes]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((n) => `${n.id}:${n.level_id}:${n.x_mm}:${n.y_mm}`)
    .join(';');
  const walls = [...scene.walls]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((w) => `${w.id}:${w.a}:${w.b}`)
    .join(';');
  const rooms = [...scene.rooms]
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((r) => `${r.id}:${r.level_id}:${r.type}:${r.anchor.x_mm}:${r.anchor.y_mm}`)
    .join(';');
  const openings = [...scene.openings]
    .filter((o) => o.kind === 'window')
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((o) => `${o.id}:${o.wall_id}:${o.offset_mm}:${o.width_mm}`)
    .join(';');
  const levels = [...scene.levels]
    .map((l) => l.id)
    .sort()
    .join(';');
  return `nodes[${nodes}]walls[${walls}]rooms[${rooms}]win[${openings}]lvl[${levels}]north[${JSON.stringify(scene.north ?? null)}]facing[${scene.facing ?? ''}]`;
}

export interface SolarCacheInputs {
  scene: PlanScene;
  cityLat: number;
  cityLon: number;
  northBearingDeg: number;
  config?: SampleConfig;
  modelVersion?: string;
}

/** A stable key over everything the estimate depends on. Equal keys mean the estimate is unchanged. */
export function planSolarCacheKey(inputs: SolarCacheInputs): string {
  const config = inputs.config ?? DEFAULT_SAMPLES;
  const version = inputs.modelVersion ?? SOLAR_MODEL_VERSION;
  const parts = [
    version,
    inputs.cityLat.toFixed(4),
    inputs.cityLon.toFixed(4),
    inputs.northBearingDeg.toFixed(3),
    `s:${config.startHour}-${config.endHour}-${config.stepMinutes}`,
    `d:${config.dates.map((d) => `${d.year}-${d.month}-${d.day}`).join('|')}`,
    sceneSignature(inputs.scene),
  ];
  return `${version}:${fnv1a(parts.join('\n'))}`;
}

/** Whether to recompute: true when there is no previous key or it differs from the current one. */
export function shouldRecomputeSolar(
  previousKey: string | null | undefined,
  currentKey: string,
): boolean {
  return previousKey !== currentKey;
}
