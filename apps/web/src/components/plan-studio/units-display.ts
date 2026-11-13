import type { PlanScene } from '@tatva/contracts';
import { MM_PER_INCH } from '@tatva/design';

/**
 * BF-011: sizes for the Simple mode, in homeowner words (D-BF-0113). They follow the person:
 * feet and inches by default, as SD-29 recommends (not yet decided), and metres with one decimal
 * for a metric plan. Never millimetres. Canvas labels move to these helpers in BF-060; until then
 * a metric plan may still show millimetres on the canvas.
 */
export type SimpleUnits = 'imperial' | 'metric';

/** "imperial" and "both" (every PS-1 plan) read as feet and inches; only "metric" reads as metres. */
export function simpleUnits(displayUnits: PlanScene['display_units']): SimpleUnits {
  return displayUnits === 'metric' ? 'metric' : 'imperial';
}

/** "14 ft 6 in", "14 ft" (no "0 in"), rounded to the nearest inch. */
export function feetInches(mm: number): string {
  const inches = Math.round(Math.max(0, mm) / MM_PER_INCH);
  const ft = Math.floor(inches / 12);
  const rest = inches % 12;
  return rest === 0 ? `${ft} ft` : `${ft} ft ${rest} in`;
}

/** "4.4 m": metres with one decimal. */
export function metres(mm: number): string {
  return `${(Math.max(0, mm) / 1_000).toFixed(1)} m`;
}

/** "14 ft x 16 ft" or "4.3 m x 4.9 m": width by depth. */
export function roomSize(wmm: number, dmm: number, units: SimpleUnits): string {
  const f = units === 'metric' ? metres : feetInches;
  return `${f(wmm)} x ${f(dmm)}`;
}
