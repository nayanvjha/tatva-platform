/**
 * SI-001 solar module (D-SI-01, D-SI-02). Deterministic sun position and a per-room sun estimate,
 * computed from pure astronomy and plan geometry: no network, no paid API, no AI. Nothing here is
 * user-facing on its own; SI-002 consumes the estimate for the "light and solar" pillar of the
 * Spatial Intelligence index. Estimates are derived, so they are stored in the scene/results JSON
 * and recomputed, never in a new table (D-SI-02).
 */

import type { PlanScene } from '@tatva/contracts';
import { resolveNorth, type NorthHints } from '../plan/vastu/north';
import {
  DEFAULT_SAMPLES,
  roomSolarEstimates,
  type RoomSolarEstimate,
  type SampleConfig,
} from './exposure';
import { cityGeo, type GeoPoint } from './geo';

export * from './position';
export * from './geo';
export * from './exposure';
export * from './cache';
export * from './sunpath';

/** Why a plan has no solar estimate: the city is not in the table, or north is unknown. */
export type SolarUnavailable = 'unknown_city' | 'unknown_north';

export interface PlanSolar {
  /** Present when the estimate could be computed. */
  city?: GeoPoint;
  northBearingDeg?: number;
  northAssumed?: boolean;
  estimates: RoomSolarEstimate[];
  /** Set when the estimate could not be computed. */
  unavailable?: SolarUnavailable;
  /** The sampling used, for provenance. */
  samples: SampleConfig;
}

/**
 * The per-room solar estimate for a whole plan, resolving the city to coordinates and true north
 * from the scene and the home requirements. Deterministic. When the city is unknown or north cannot
 * be resolved, `estimates` is empty and `unavailable` says which.
 */
export function roomSolarEstimatesForPlan(
  scene: PlanScene,
  city: string | null | undefined,
  northHints: NorthHints = {},
  config: SampleConfig = DEFAULT_SAMPLES,
): PlanSolar {
  const geo = cityGeo(city);
  if (!geo) return { estimates: [], unavailable: 'unknown_city', samples: config };
  const north = resolveNorth(scene, northHints);
  if (!north) return { estimates: [], city: geo, unavailable: 'unknown_north', samples: config };
  const estimates = roomSolarEstimates(scene, geo, north.bearing_deg, config);
  return {
    city: geo,
    northBearingDeg: north.bearing_deg,
    northAssumed: north.assumed,
    estimates,
    samples: config,
  };
}
