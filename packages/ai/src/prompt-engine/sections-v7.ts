import {
  READING_ROOM_LABELS,
  WORKSPACE_ROOM_TYPE_LABELS,
  readingWord,
  type GenerationSpec,
  type RoomReadingV3,
} from '@tatva/contracts';
import type { CompilerFragmentsV7 } from './fragments';
import { cleanKeepList, keepListWords } from './keep-list';
import { isSacredLabel, mentionsSacred, sacredFromReading } from './sacred';

/**
 * AIA-2 (W3): whether the member's own words ask to change what the room is used for or which
 * furniture it has ("turn it into a study", "replace the bed with a sofa", "remove the desks",
 * "make it a living room"). Words only, matched on whole words. A plain restyle ("make the bed
 * walnut") is not a change of function.
 */
export const FUNCTION_CHANGE_RE =
  /\b(?:(?:turn|turning|convert|converting|transform|transforming|change|changing|repurpose|repurposing)\b[^.]{0,40}?\b(?:into|to an?|as an?)\b|replace|replacing|swap|swapping|remove|removing|get rid of|take out|instead of|no (?:bed|cot|desks?|chairs?|wardrobe|screen)|make (?:it|this|the room|this room) (?:into |an? )(?!more|less|bit|little|brighter|darker|warmer|cooler|calmer))/i;

/** Whether the member's own words ask to change the room's use or its main furniture. */
export function asksFunctionChange(words: string | null | undefined): boolean {
  return !!words && FUNCTION_CHANGE_RE.test(words.replace(/[_-]+/g, ' '));
}

const lower = (s: string) => s.toLowerCase();

/**
 * The room the compiler names: the member's room type setting, else the room reading's guess when it
 * is not a low-confidence guess. Null when neither says (then the "keep what the photo shows" rule).
 */
export function roomWordsV7(spec: GenerationSpec, reading: RoomReadingV3 | null): string | null {
  if (spec.room_type !== 'auto') return lower(WORKSPACE_ROOM_TYPE_LABELS[spec.room_type]);
  const guess = reading?.room_type_guess;
  if (!guess || guess === 'other') return null;
  if (reading.field_confidence.room_type.level === 'low') return null;
  return READING_ROOM_LABELS[guess];
}

/**
 * The main furniture the room reading saw, as plain words (most confident first, at most six,
 * low-confidence pieces left out). Religious objects are named by the sacred rule instead.
 */
export function furnitureFromReading(reading: RoomReadingV3 | null): string[] {
  if (!reading) return [];
  const out: string[] = [];
  for (const f of [...reading.furniture].sort((a, b) => b.confidence.score - a.confidence.score)) {
    if (f.confidence.level === 'low' || isSacredLabel(f.category)) continue;
    const w = `the ${readingWord(f.category)}`;
    if (!out.includes(w)) out.push(w);
    if (out.length >= 6) break;
  }
  return out;
}

const FIXED_FEATURES = new Set([
  'grille',
  'beam',
  'column',
  'ceiling_fan',
  'loft',
  'arch',
  'skylight',
  'staircase',
  'built_in_wardrobe',
]);

/**
 * The fixed elements the room reading saw, as plain words, at most eight: the kinds of opening
 * (windows, doors, ventilators, archways; plural when there are several), then the fixed features
 * (grilles, beams, columns, the ceiling fan and the like). Low-confidence items are left out. Where
 * each opening sits is already in the room facts section.
 */
export function fixedFromReading(reading: RoomReadingV3 | null): string[] {
  if (!reading) return [];
  const out: string[] = [];
  const add = (w: string) => {
    if (w && !out.includes(w) && out.length < 8) out.push(w);
  };
  const counts = new Map<string, number>();
  for (const o of [...reading.windows, ...reading.doors]) {
    if (o.confidence.level === 'low') continue;
    counts.set(o.kind, (counts.get(o.kind) ?? 0) + 1);
  }
  for (const [kind, n] of counts) {
    const w = readingWord(kind);
    add(`the ${n > 1 ? (w.endsWith('s') ? w : `${w}s`) : w}`);
  }
  for (const f of reading.features) {
    if (f.confidence.level === 'low' || !FIXED_FEATURES.has(f.slug)) continue;
    add(`the ${readingWord(f.slug)}`);
  }
  return out;
}

/**
 * AIA-2: the compiler v7 `preservation` section, built on v6 (mode rule, sacred objects, keep list).
 * In order: the mode's rule; the framing rule (every mode; it replaces the c5 camera rule); the room
 * function rule (unless the member's words ask to change the room's use or furniture), naming the
 * room and its main furniture when the settings or the reading know them, or saying the room was not
 * read; the fixed-element rule (strict and flexible: exactly as they are; conceptual: places kept,
 * finishes may change) with what the reading saw; the sacred object rule and the keep list (as v6).
 * `named: false` leaves out the reading's lists (the compact form the compiler uses only when the
 * full form would cut the member's words).
 */
export function preservationV7(
  f: CompilerFragmentsV7,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
  keepList: readonly string[] | null | undefined,
  o: { named?: boolean } = {},
): string {
  const named = o.named !== false;
  const mode = spec.preservation;
  const parts = [f[`preservation.${mode}`], f['preservation.frame']];
  if (asksFunctionChange(spec.prompt_text)) parts.push(f['preservation.function.asked']);
  else {
    parts.push(f['preservation.function']);
    const room = roomWordsV7(spec, reading);
    if (room) parts.push(f['preservation.function.room'].replace(/\{room\}/g, room));
    else if (!reading) parts.push(f['preservation.function.unknown']);
    const furniture = named ? furnitureFromReading(reading) : [];
    if (furniture.length)
      parts.push(f['preservation.function.furniture'].replace('{items}', keepListWords(furniture)));
  }
  parts.push(mode === 'conceptual' ? f['preservation.fixed.conceptual'] : f['preservation.fixed']);
  const fixed = named ? fixedFromReading(reading) : [];
  if (fixed.length)
    parts.push(f['preservation.fixed.named'].replace('{items}', keepListWords(fixed)));
  const asked = mode !== 'strict' && mentionsSacred(spec.prompt_text);
  parts.push(asked ? f['preservation.sacred.asked'] : f['preservation.sacred']);
  const sacred = sacredFromReading(reading);
  if (sacred.length)
    parts.push(f['preservation.sacred.named'].replace('{objects}', keepListWords(sacred)));
  const items = cleanKeepList(keepList);
  if (items.length)
    parts.push(f['preservation.keep_list'].replace('{items}', keepListWords(items)));
  return parts.join(' ');
}
