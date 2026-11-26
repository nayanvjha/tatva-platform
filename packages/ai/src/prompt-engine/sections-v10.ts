import type { GenerationSpec, RoomReadingV3 } from '@tatva/contracts';
import { doorListWords, doorsFromReading, isWallItemLabel, wallItemsFromReading } from './doors';
import type { CompilerFragmentsV10 } from './fragments';
import { cleanKeepList, keepListWords } from './keep-list';
import { mentionsPersonal, personalFromReading } from './personal';
import { mentionsSacred, sacredFromReading } from './sacred';
import { asksFunctionChange } from './sections-v7';
import { fixedFromReadingV8 } from './sections-v8';
import { furnitureFromReadingV9, roomWordsV9 } from './sections-v9';

/** v9's main furniture list without the small wall items (the wall item rule names them). */
export function furnitureFromReadingV10(reading: RoomReadingV3 | null): string[] {
  return furnitureFromReadingV9(reading).filter(
    (w) => !isWallItemLabel(w.replace(/^the /, '').replace(/\s+/g, '-')),
  );
}

const DOOR_WORD_RE = /^the (?:balcony )?doors?$/;

/** v8's fixed elements; when the doors are named apart, without the bare "the door". */
export function fixedFromReadingV10(
  reading: RoomReadingV3 | null,
  o: { doorsNamed: boolean },
): string[] {
  const all = fixedFromReadingV8(reading);
  return o.doorsNamed ? all.filter((w) => !DOOR_WORD_RE.test(w)) : all;
}

/**
 * Which optional named lists the v10 preservation section carries. The compiler drops them in this
 * order when the instruction is too long: the furniture list, the fixed-element list (these two are
 * v9's compact form), the wall items, then the doors. Sacred and personal items are always named.
 */
export interface NamedListsV10 {
  furniture: boolean;
  fixed: boolean;
  wall: boolean;
  doors: boolean;
}
export const NAMED_LEVELS_V10: readonly NamedListsV10[] = [
  { furniture: true, fixed: true, wall: true, doors: true },
  { furniture: false, fixed: true, wall: true, doors: true },
  { furniture: false, fixed: false, wall: true, doors: true },
  { furniture: false, fixed: false, wall: false, doors: true },
  { furniture: false, fixed: false, wall: false, doors: false },
];

/**
 * The compiler v10 `preservation` section, built on v9. In order: the mode rule (strict: v9's rule
 * in fewer words, with v9's "never a sofa, daybed or TV unit" line, then the soft furnishing rule;
 * flexible and conceptual as v9); the framing rule; the function rule (flexible and conceptual;
 * strict's own rule covers it) with the room and, in strict and flexible, its furniture (as v9,
 * less the wall items); the fixed-element rule (strict and flexible: each door kept with its shape, panels or
 * flush face, covering, colour and handle; conceptual: v7's, places kept, finishes free) and what
 * the reading saw; the doors the reading saw by wall, side and covering (conceptual: by wall and
 * side, place and size kept); in strict and flexible the small wall item rule (mirrors, clocks,
 * shelves, hooks and rails, switchboards) with the ones the reading saw; the sacred and personal
 * item rules (as v9); the keep list.
 */
export function preservationV10(
  f: CompilerFragmentsV10,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
  keepList: readonly string[] | null | undefined,
  named: NamedListsV10 = NAMED_LEVELS_V10[0]!,
): string {
  const mode = spec.preservation;
  const parts =
    mode === 'strict'
      ? [f['preservation.strict10'], f['preservation.soft10'], f['preservation.frame10']]
      : mode === 'flexible'
        ? [f['preservation.flexible9'], f['preservation.frame10']]
        : [f['preservation.conceptual'], f['preservation.frame10']];
  if (asksFunctionChange(spec.prompt_text)) parts.push(f['preservation.function.asked']);
  else {
    // Strict: the strict rule already keeps each piece's type and the room's use.
    if (mode !== 'strict')
      parts.push(
        mode === 'conceptual'
          ? f['preservation.function9.conceptual']
          : f['preservation.function10'],
      );
    const room = roomWordsV9(spec, reading);
    if (room) parts.push(f['preservation.function.room9'].replace(/\{room\}/g, room));
    else if (!reading) parts.push(f['preservation.function.unknown']);
    const furniture =
      named.furniture && mode !== 'conceptual' ? furnitureFromReadingV10(reading) : [];
    if (furniture.length)
      parts.push(f['preservation.function.furniture'].replace('{items}', keepListWords(furniture)));
  }
  parts.push(
    mode === 'conceptual' ? f['preservation.fixed.conceptual'] : f['preservation.fixed10'],
  );
  const doors = named.doors ? doorsFromReading(reading, { faces: mode !== 'conceptual' }) : [];
  const fixed = named.fixed ? fixedFromReadingV10(reading, { doorsNamed: doors.length > 0 }) : [];
  if (fixed.length)
    parts.push(f['preservation.fixed.named8'].replace('{items}', keepListWords(fixed)));
  if (doors.length)
    parts.push(
      f[
        mode === 'conceptual'
          ? 'preservation.doors.named10.conceptual'
          : 'preservation.doors.named10'
      ].replace('{items}', doorListWords(doors)),
    );
  if (mode !== 'conceptual') {
    parts.push(
      f[mode === 'strict' ? 'preservation.wall10.strict' : 'preservation.wall10.flexible'],
    );
    const wall = named.wall ? wallItemsFromReading(reading) : [];
    if (wall.length)
      parts.push(f['preservation.wall10.named'].replace('{items}', keepListWords(wall)));
  }
  const personalAsked = mentionsPersonal(spec.prompt_text);
  const sacredAsked = mode !== 'strict' && mentionsSacred(spec.prompt_text);
  const sacred = sacredFromReading(reading);
  const personal = personalFromReading(reading);
  if (!personalAsked && !sacredAsked) {
    parts.push(f['preservation.keepsakes10']);
    const all = [...sacred, ...personal];
    if (all.length)
      parts.push(f['preservation.personal.named'].replace('{items}', keepListWords(all)));
  } else {
    parts.push(personalAsked ? f['preservation.personal.asked'] : f['preservation.personal']);
    if (personal.length)
      parts.push(f['preservation.personal.named'].replace('{items}', keepListWords(personal)));
    parts.push(sacredAsked ? f['preservation.sacred.asked'] : f['preservation.sacred']);
    if (sacred.length)
      parts.push(f['preservation.sacred.named'].replace('{objects}', keepListWords(sacred)));
  }
  const items = cleanKeepList(keepList);
  if (items.length)
    parts.push(f['preservation.keep_list'].replace('{items}', keepListWords(items)));
  return parts.join(' ');
}
