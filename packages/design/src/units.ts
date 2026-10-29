/**
 * Lengths are stored as integer millimetres. Feet and inches are a labelled conversion only
 * (1 ft = 304.8 mm exactly, rounded to the nearest millimetre on input; 24/04 §4.1).
 */

export const MM_PER_FOOT = 304.8;
export const MM_PER_INCH = 25.4;

export type LengthUnit = 'mm' | 'cm' | 'm' | 'ft' | 'in';

export function toMm(value: number, unit: LengthUnit): number {
  switch (unit) {
    case 'mm':
      return Math.round(value);
    case 'cm':
      return Math.round(value * 10);
    case 'm':
      return Math.round(value * 1000);
    case 'ft':
      return Math.round(value * MM_PER_FOOT);
    case 'in':
      return Math.round(value * MM_PER_INCH);
  }
}

/** "2,134 mm (7 ft 0 in)": millimetres first, the imperial conversion labelled as approximate. */
export function formatMm(mm: number, withImperial = false): string {
  const metric = `${Math.round(mm).toLocaleString('en-IN')} mm`;
  if (!withImperial) return metric;
  const totalInches = Math.round(mm / MM_PER_INCH);
  const ft = Math.floor(totalInches / 12);
  const inch = totalInches % 12;
  return `${metric} (about ${ft} ft ${inch} in)`;
}

/**
 * Parses what people type for a length: "3 ft", "3'6\"", "3 feet 6 inches", "1067", "106.7 cm",
 * "2.4 m". A bare number is millimetres. Returns null when it cannot be read; never guesses.
 */
export function parseLength(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/,/g, '');
  if (!t) return null;
  const ftIn =
    /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inch|inches)?)?$/.exec(t);
  if (ftIn) {
    const ft = Number(ftIn[1]);
    const inch = ftIn[2] ? Number(ftIn[2]) : 0;
    return Math.round(ft * MM_PER_FOOT + inch * MM_PER_INCH);
  }
  const unit = /^(\d+(?:\.\d+)?)\s*(mm|cm|m|in|inch|inches|")?$/.exec(t);
  if (!unit) return null;
  const n = Number(unit[1]);
  switch (unit[2]) {
    case undefined:
    case 'mm':
      return Math.round(n);
    case 'cm':
      return toMm(n, 'cm');
    case 'm':
      return toMm(n, 'm');
    default:
      return toMm(n, 'in');
  }
}
