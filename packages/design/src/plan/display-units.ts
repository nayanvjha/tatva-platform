import type { PlanScene } from '@tatva/contracts';
import { MM_PER_INCH } from '../units';

/**
 * BF-011's homeowner sizes (D-BF-0113), moved here by BF-070 so the engine's design context and the
 * web show sizes the same way; `apps/web/.../plan-studio/units-display.ts` re-exports them. Sizes
 * follow the person: feet and inches by default, as SD-29 recommends (not yet decided), and metres
 * with one decimal for a metric plan. Never millimetres.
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

/** Square millimetres in one square foot. */
const MM2_PER_SQ_FT = 92_903.04;

/**
 * BF-050: an area as the option cards say it, square feet first when the person uses feet:
 * "about 1,150 sq ft (107 m²)", or "about 107 m²" for a metric plan. Whole numbers, rounded.
 */
export function areaAbout(mm2: number, units: SimpleUnits): string {
  const a = Math.max(0, mm2);
  const sqm = Math.round(a / 1_000_000).toLocaleString('en-IN');
  if (units === 'metric') return `about ${sqm} m²`;
  return `about ${Math.round(a / MM2_PER_SQ_FT).toLocaleString('en-IN')} sq ft (${sqm} m²)`;
}

/** "174 sq ft" (whole square feet) or "16.2 sq m" (one decimal). */
export function areaText(mm2: number, units: SimpleUnits): string {
  const a = Math.max(0, mm2);
  return units === 'metric'
    ? `${(a / 1_000_000).toFixed(1)} sq m`
    : `${Math.round(a / MM2_PER_SQ_FT).toLocaleString('en-IN')} sq ft`;
}

/**
 * AHS-P03.6: a modelled piece's length, finer than a room's: furniture is made to the millimetre,
 * and `metres` would show 450 and 500 mm both as "0.5 m". Whole millimetres for a metric plan
 * ("1200 mm"); feet and inches from one foot up ("3 ft 11 in"), and inches to the nearest half
 * below it ("1.5 in"), so a leg section or a corner radius change stays visible.
 */
export function pieceLength(mm: number, units: SimpleUnits): string {
  const v = Math.max(0, mm);
  if (units === 'metric') return `${Math.round(v)} mm`;
  const inches = v / MM_PER_INCH;
  if (inches >= 12) return feetInches(v);
  return `${Math.round(inches * 2) / 2} in`;
}

/** Cubic millimetres in one litre. */
const MM3_PER_LITRE = 1_000_000;

/**
 * AHS-P03.3: a modelled part's volume, the same in either unit setting (furniture volume is not a
 * feet-and-inches measure): litres with one decimal from one litre up ("12.4 litres"), else whole
 * cubic centimetres ("250 cm³"). A volume above zero never shows as "0 cm³".
 */
export function pieceVolume(mm3: number): string {
  const v = Math.max(0, mm3);
  if (v >= MM3_PER_LITRE) return `${(v / MM3_PER_LITRE).toFixed(1)} litres`;
  const cm3 = Math.round(v / 1_000);
  return `${v > 0 && cm3 === 0 ? 'under 1' : cm3.toLocaleString('en-IN')} cm³`;
}
