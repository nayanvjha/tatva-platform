import type { AiCapability } from '@tatva/contracts';
import type { BusinessViolation } from './validate';

/**
 * Capability output hooks (D-TB-14). J-30 calls a capability's hook after the generic schema and
 * business checks; a hook issue ends the run `blocked_policy` with no regeneration. Room analysis
 * never states a measurement: a photo cannot give one, and a number with a unit reads as a fact the
 * homeowner may build from (MB-9 capability 02, prompt 68.13).
 */

/**
 * A number followed by a length or area unit, a feet-and-inches mark, or a "3 x 4" size. Wider than
 * the generic `measurement` rule: it also catches a bare "m" ("3 m wide"), "m²", "sqm" and "yd". A
 * plain count ("2 windows", "3 mirrors") passes because the unit must end the word.
 */
export const MEASUREMENT_RE = new RegExp(
  [
    String.raw`\d+(?:[.,]\d+)?\s*(?:sq\.?\s*(?:ft|feet|foot|m|metres?|meters?|yds?)|square\s+(?:feet|foot|metres?|meters?)|sqft|sqm|m²|m2|mm|cm|km|metres?|meters?|m|ft|feet|foot|inch(?:es)?|yards?|yds?)(?![a-z])`,
    String.raw`\d+(?:\.\d+)?\s*(?:'|"|′|″)`,
    String.raw`\d+(?:\.\d+)?\s*(?:x|×|by)\s*\d+(?:\.\d+)?`,
  ].join('|'),
  'i',
);

function strings(value: unknown, path: string, out: { path: string; text: string }[]) {
  if (typeof value === 'string') out.push({ path, text: value });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      strings(v, `${path}.${k}`, out);
  }
  return out;
}

/** Every string under `value`; slugs are read with their dashes as spaces ("10-ft-table"). */
export function measurementIssues(value: unknown, path = '$'): BusinessViolation[] {
  return strings(value, path, [])
    .filter(({ text }) => MEASUREMENT_RE.test(text.replace(/-/g, ' ')))
    .map(({ path: p }) => ({ path: p, rule: 'measurement' }));
}

export type OutputHook = (output: unknown) => BusinessViolation[];

export const OUTPUT_HOOKS: Partial<Record<AiCapability, OutputHook>> = {
  room_analysis: (output) => measurementIssues(output),
};
