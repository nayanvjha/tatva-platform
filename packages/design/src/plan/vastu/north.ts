import type { PlanScene, RequirementNorth } from '@tatva/contracts';
import type { Facing } from '@tatva/contracts';
import { FACING_NORTH_BEARING, planNorth } from '../model';

/**
 * BF-191 north (sub-task 4, D-BF-1912). Directions come from true north, kept apart from the way
 * the front faces, and are never guessed: no image, screen edge or drawing top is read as north.
 *
 * The spec's names map onto the existing contract without renaming it:
 * - `user` is `user`;
 * - `site_plan` is the existing `drawing` (a north arrow read from an uploaded plan);
 * - `site_verified` is `site_verified`;
 * - `same_as_facing_assumed` is the engine's `from_facing`: derived when read, never stored, and
 *   always `assumed: true`.
 */

export type VastuNorthSource = 'user' | 'drawing' | 'site_verified' | 'from_facing';

export interface ResolvedNorth {
  /** Clockwise from the top of the sheet to true north, in degrees, 0 to under 360. */
  bearing_deg: number;
  source: VastuNorthSource;
  /** True when north was taken from the facing, not set by a person or a drawing. */
  assumed: boolean;
}

/** The spec `10` name for each engine source (for documents and screens). */
export const NORTH_SOURCE_SPEC_NAME: Record<VastuNorthSource, string> = {
  user: 'user',
  drawing: 'site_plan',
  site_verified: 'site_verified',
  from_facing: 'same_as_facing_assumed',
};

/** What north resolution may read from `HomeRequirements` besides the plan. */
export interface NorthHints {
  north?: RequirementNorth | null;
  facing?: Facing | null;
}

/**
 * True north for Vastu: a stored north always wins over the facing; then a north the person gave
 * in their requirements (`user` or `drawing`); then north taken from the facing (assumed); else
 * null. Pure: no clock, no randomness.
 */
export function resolveNorth(
  plan: Pick<PlanScene, 'north' | 'facing'>,
  hints: NorthHints = {},
): ResolvedNorth | null {
  if (plan.north) {
    const n = planNorth(plan)!;
    return { bearing_deg: n.bearing_deg, source: plan.north.source, assumed: false };
  }
  const req = hints.north;
  if (req && req.source !== 'same_as_facing_assumed')
    return { bearing_deg: req.bearing_deg, source: req.source, assumed: false };
  const facing = plan.facing ?? hints.facing ?? null;
  if (facing)
    return { bearing_deg: FACING_NORTH_BEARING[facing], source: 'from_facing', assumed: true };
  if (req) return { bearing_deg: req.bearing_deg, source: 'from_facing', assumed: true };
  return null;
}

/** True north on the sheet (x right, y down) as a unit vector, and east a quarter turn clockwise. */
export function northAxes(bearing_deg: number): {
  n: { x: number; y: number };
  e: { x: number; y: number };
} {
  const r = (bearing_deg * Math.PI) / 180;
  const s = Math.sin(r);
  const c = Math.cos(r);
  // Bearing 0: north is up the sheet (y negative); 90: north is to the right.
  return { n: { x: s, y: -c }, e: { x: c, y: s } };
}
