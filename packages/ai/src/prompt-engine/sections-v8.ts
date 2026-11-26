import { readingWord, type GenerationSpec, type RoomReadingV3 } from '@tatva/contracts';
import type { CompilerFragmentsV8 } from './fragments';
import { cleanKeepList, keepListWords } from './keep-list';
import { isSacredLabel, mentionsSacred, sacredFromReading } from './sacred';
import { asksFunctionChange, fixedFromReading, roomWordsV7 } from './sections-v7';

/**
 * AIA (compiler v8): a reading slug that names a wall-mounted appliance, as plain words, or null.
 * Window and split AC units, air coolers and geysers are fixed: the member cannot move them cheaply,
 * so the image must not remove or restyle them.
 */
export function applianceWords(slug: string): string | null {
  const s = slug.toLowerCase();
  if (/(^|-)(ac|aircon|air-conditioner|air-conditioning|airconditioner)(-|$)/.test(s)) {
    if (/(^|-)window(-|$)/.test(s)) return 'the window AC unit';
    if (/(^|-)split(-|$)/.test(s)) return 'the split AC unit';
    return 'the AC unit';
  }
  if (/(^|-)(air-)?cooler(-|$)/.test(s)) return 'the air cooler';
  if (/(^|-)(geyser|water-heater)(-|$)/.test(s)) return 'the geyser';
  return null;
}

/** Whether a covering slug describes a grille or bars ("grille", "iron-bars", "arched-grill"). */
const GRILLE_RE = /(^|-)(grille|grilles|grill|grills|bars|railing)(-|$)/;

/**
 * The window grilles the reading saw, as plain words ("the arched window grille"), at most two.
 * From a window's `covering` slug, then the `grille` feature. Low-confidence items are left out.
 */
export function grillesFromReading(reading: RoomReadingV3 | null): string[] {
  if (!reading) return [];
  const out: string[] = [];
  const add = (w: string) => {
    if (!out.includes(w) && out.length < 2) out.push(w);
  };
  for (const w of reading.windows) {
    if (w.confidence.level === 'low' || !w.covering || !GRILLE_RE.test(w.covering)) continue;
    const arched = /(^|-)arch(ed)?(-|$)/.test(w.covering);
    const bars = /(^|-)bars(-|$)/.test(w.covering);
    add(`the ${arched ? 'arched ' : ''}window ${bars ? 'bars' : 'grille'}`);
  }
  if (
    out.length === 0 &&
    reading.features.some((f) => f.slug === 'grille' && f.confidence.level !== 'low')
  )
    add('the window grille');
  return out;
}

/**
 * The wall appliances the reading saw (window or split AC units, coolers, geysers), from the
 * furniture list, the ceiling fixtures and the occlusions. Low-confidence furniture is left out.
 */
export function appliancesFromReading(reading: RoomReadingV3 | null): string[] {
  if (!reading) return [];
  const out: string[] = [];
  const add = (slug: string) => {
    const w = applianceWords(slug);
    if (w && !out.includes(w) && out.length < 3) out.push(w);
  };
  for (const f of reading.furniture) if (f.confidence.level !== 'low') add(f.category);
  for (const x of reading.ceiling.fixtures) add(x);
  for (const o of reading.occlusions) add(o.what);
  return out;
}

/**
 * The fixed elements compiler 8 names: v7's list (openings, beams, the fan and the like) with the
 * bare grille replaced by the window grilles, then the wall appliances. At most ten.
 */
export function fixedFromReadingV8(reading: RoomReadingV3 | null): string[] {
  if (!reading) return [];
  const grilles = grillesFromReading(reading);
  const base = fixedFromReading(reading).filter((w) => !(grilles.length && w === 'the grille'));
  return [...new Set([...base, ...grilles, ...appliancesFromReading(reading)])].slice(0, 10);
}

/**
 * The main furniture the reading saw, as v7 (most confident first, at most six, low-confidence and
 * sacred pieces left out), without the wall appliances (they are named as fixed elements).
 */
export function furnitureFromReadingV8(reading: RoomReadingV3 | null): string[] {
  if (!reading) return [];
  const out: string[] = [];
  for (const f of [...reading.furniture].sort((a, b) => b.confidence.score - a.confidence.score)) {
    if (f.confidence.level === 'low' || isSacredLabel(f.category) || applianceWords(f.category))
      continue;
    const w = `the ${readingWord(f.category)}`;
    if (!out.includes(w)) out.push(w);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * The compiler v8 `preservation` section, built on v7. In order: the mode rule (strict uses the
 * styled strict rule: furniture and positions kept, still designed); in strict, the soft furnishing
 * and declutter rule; the framing rule; the function rule with the room and its furniture (as v7);
 * the fixed-element rule (strict and flexible: v8's with windows, grilles and wall appliances;
 * conceptual: v7's); the fixed elements the reading saw; the sacred rule and the keep list (as v6).
 * `named: false` leaves out the reading's lists (the compact form for long member words).
 */
export function preservationV8(
  f: CompilerFragmentsV8,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
  keepList: readonly string[] | null | undefined,
  o: { named?: boolean } = {},
): string {
  const named = o.named !== false;
  const mode = spec.preservation;
  const parts =
    mode === 'strict'
      ? [f['preservation.strict.styled'], f['preservation.soft'], f['preservation.frame8']]
      : [f[`preservation.${mode}`], f['preservation.frame8']];
  if (asksFunctionChange(spec.prompt_text)) parts.push(f['preservation.function.asked']);
  else {
    parts.push(f['preservation.function8']);
    const room = roomWordsV7(spec, reading);
    if (room) parts.push(f['preservation.function.room'].replace(/\{room\}/g, room));
    else if (!reading) parts.push(f['preservation.function.unknown']);
    const furniture = named ? furnitureFromReadingV8(reading) : [];
    if (furniture.length)
      parts.push(f['preservation.function.furniture'].replace('{items}', keepListWords(furniture)));
  }
  parts.push(
    mode === 'conceptual' ? f['preservation.fixed.conceptual'] : f['preservation.fixed.windows'],
  );
  const fixed = named ? fixedFromReadingV8(reading) : [];
  if (fixed.length)
    parts.push(f['preservation.fixed.named8'].replace('{items}', keepListWords(fixed)));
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
