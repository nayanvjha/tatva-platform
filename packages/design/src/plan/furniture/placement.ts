import type { PlanFurniture } from '@tatva/contracts';
import type { PlaceOptions } from './commands';
import type { FurnishOptions } from './furnish';
import { FREE_STANDING_CATEGORIES } from './furnish';
import { GENERIC_ESTIMATE_LABEL, SANITARY_FURNITURE } from './generic';

/**
 * IE-M1c, M1d and M1e on screen: one placement config for every furniture path in Plan Studio
 * (the picker, words through `checkToolStep`, "Furnish the room", the selected-thing card). It is
 * read on the server from `PLAN_STUDIO_PLACEMENT` (a comma list: `clearance`, `free_standing`,
 * `bathroom_set`), so the browser cannot turn a rule on by itself. Every rule is off unless named.
 *
 * - `clearance` (IE-M1c): prefer the first valid spot with no walking-space shortfall.
 * - `free_standing` (IE-M1d, needs `clearance`): dining and coffee tables may stand away from the
 *   walls when no wall spot leaves enough walking space.
 * - `bathroom_set` (IE-M1e): "Furnish the bathroom" places a shower, a WC and a vanity or basin.
 *   Their sizes are Tatva estimates and are labelled so (`SANITARY_ESTIMATE_LINE`).
 *
 * Shortfalls stay warnings (D-BF-0901): the rules change which valid spot is chosen, never what
 * is valid.
 */
export interface PlacementConfig {
  clearance: boolean;
  free_standing: boolean;
  bathroom_set: boolean;
}

export const PLACEMENT_OFF: Readonly<PlacementConfig> = Object.freeze({
  clearance: false,
  free_standing: false,
  bathroom_set: false,
});

/** The names `PLAN_STUDIO_PLACEMENT` accepts. */
export const PLACEMENT_RULES = ['clearance', 'free_standing', 'bathroom_set'] as const;
export type PlacementRule = (typeof PLACEMENT_RULES)[number];

/**
 * `PLAN_STUDIO_PLACEMENT` to a config. Unknown names are ignored; empty or unset is all off.
 * `free_standing` without `clearance` stays off (IE-M1d needs IE-M1c).
 */
export function parsePlacementConfig(raw: string | null | undefined): PlacementConfig {
  const names = new Set(
    (raw ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const clearance = names.has('clearance');
  return {
    clearance,
    free_standing: clearance && names.has('free_standing'),
    bathroom_set: names.has('bathroom_set'),
  };
}

/** True when any rule is on. */
export function placementOn(cfg: PlacementConfig | null | undefined): boolean {
  return !!cfg && (cfg.clearance || cfg.free_standing || cfg.bathroom_set);
}

/** The `furnishRoom` options for a config. */
export function furnishPlacement(
  cfg: PlacementConfig | null | undefined,
): Pick<FurnishOptions, 'preferClearance' | 'freeStanding' | 'sanitary'> {
  if (!cfg) return {};
  return {
    ...(cfg.clearance ? { preferClearance: true } : {}),
    ...(cfg.clearance && cfg.free_standing ? { freeStanding: true } : {}),
    ...(cfg.bathroom_set ? { sanitary: true } : {}),
  };
}

/**
 * The `placeFurniture` options for one piece under a config. `build` makes the piece that would
 * stand at a candidate spot. A piece asked for against one wall (`against`) is never moved off the
 * walls: `free_standing` applies only when no wall was named.
 */
export function placementOptions(
  cfg: PlacementConfig | null | undefined,
  build: (at: { x_mm: number; y_mm: number; rotation_deg: number }) => PlanFurniture,
  category: string,
  base: PlaceOptions = {},
): PlaceOptions {
  if (!cfg?.clearance || base.near) return base;
  return {
    ...base,
    preferClearance: build,
    ...(cfg.free_standing && !base.against && FREE_STANDING_CATEGORIES.has(category)
      ? { freeStanding: true }
      : {}),
  };
}

/** IE-M1e: the categories of the bathroom fixtures, whose sizes are all Tatva estimates. */
export const SANITARY_CATEGORIES: ReadonlySet<string> = new Set(
  SANITARY_FURNITURE.map((f) => f.category),
);

/** The line under a bathroom set: its sizes are estimates, said plainly. */
export const SANITARY_ESTIMATE_LINE = `Bathroom fixture sizes: ${GENERIC_ESTIMATE_LABEL}. Check them with your plumber or supplier.`;
