import type { MeasurementState, PlanSource, PlanStatusStep, RoomType } from '@tatva/contracts';
import { MM_PER_INCH, parseLength } from '@tatva/design';

export type Units = 'metric' | 'imperial';

export function len(mm: number, units: Units): string {
  if (units === 'metric') return `${Math.round(mm).toLocaleString('en-IN')} mm`;
  const inches = Math.round(mm / MM_PER_INCH);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
}

/** Both systems, metric first: "3,600 mm (11 ft 10 in)". */
export function lenBoth(mm: number): string {
  return `${len(mm, 'metric')} (${len(mm, 'imperial')})`;
}

export function area(mm2: number, units: Units): string {
  if (units === 'metric')
    return `${(mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} m²`;
  return `${Math.round(mm2 / 92_903.04).toLocaleString('en-IN')} sq ft`;
}

export const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  living: 'Living room',
  bedroom: 'Bedroom',
  master_bedroom: 'Master bedroom',
  kids_bedroom: "Children's bedroom",
  kitchen: 'Kitchen',
  dining: 'Dining',
  bathroom: 'Bathroom',
  balcony: 'Balcony',
  study: 'Study',
  pooja: 'Pooja',
  foyer: 'Foyer',
  utility: 'Utility',
  other: 'Other (passage, store)',
};

// BF-198 (D-BF-1984): a value the layout rules or the plan reader estimated reads "Tatva's guess,
// please check" (the BF-160 pack's and BF-170 accessible name's words), never "AI estimate": the
// rule path says "AI" only inside an exact honesty label. The stored source id stays `ai_estimate`.
export const SOURCE_LABEL: Record<PlanSource, string> = {
  user: 'Entered by you',
  ai_estimate: "Tatva's guess, please check",
  extracted: 'Found in your plan image',
  calibrated: 'Traced on a scaled plan',
  sensor: 'Measured (not yet confirmed on site)',
  site_verified: 'Verified on site',
};

export const SOURCE_HELP: Record<PlanSource, string> = {
  user: 'You typed or drew this. Good for planning; measure on site before anything is made.',
  ai_estimate: 'The generator chose this. Check or type the real size.',
  extracted: 'The wall finder read this from your image. Check every wall.',
  calibrated: 'Scaled from a known length on your plan.',
  sensor: 'From a laser or scan reading, waiting for on-site confirmation.',
  site_verified: 'Measured on site by a named person.',
};

export const STATE_LABEL: Record<MeasurementState, string> = {
  estimated: 'Estimated',
  calibrated: 'Calibrated',
  site_verified: 'Site verified',
};

export const STEP_LABEL: Record<PlanStatusStep, string> = {
  ai_generated: 'Tatva AI generated',
  user_edited: 'User edited',
  rule_checked: 'Rule checked',
  geometry_validated: 'Geometry validated',
  professionally_reviewed: 'Professionally reviewed',
  site_verified: 'Site verified',
  execution_approved: 'Execution approved',
};

export function download(name: string, mime: string, data: BlobPart): void {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

export function safeFileName(name: string): string {
  return (
    name
      .replace(/[^A-Za-z0-9 _-]+/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60) || 'plan'
  );
}

/**
 * A length typed in the person's units (DS-013): anything `parseLength` reads ("3.6 m", "360 cm",
 * "11 ft 10 in", "142 in"), and a bare number in the display unit: millimetres in metric, feet
 * in imperial ("12" is 12 ft). Null when it cannot be read.
 */
export function parseTypedLength(text: string, units: Units): number | null {
  const t = text.trim();
  if (units === 'imperial' && /^\d+(?:\.\d+)?$/.test(t.replace(/,/g, ''))) {
    return Math.round(Number(t.replace(/,/g, '')) * 12 * MM_PER_INCH);
  }
  return parseLength(t);
}

/** An angle in degrees ("30", "30°", "17.3 deg", "-45 degrees"), or null (D-DS-105). */
export function parseAngle(text: string): number | null {
  const m = /^(-?\d+(?:\.\d+)?)\s*(?:°|deg|degs|degree|degrees)?$/i.exec(text.trim());
  return m ? Number(m[1]) : null;
}
