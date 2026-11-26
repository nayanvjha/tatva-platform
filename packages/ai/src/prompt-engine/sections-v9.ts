import {
  WORKSPACE_ROOM_TYPE_LABELS,
  roomLogicKeys,
  type GenerationSpec,
  type RoomLogicKey,
  type RoomReadingV3,
} from '@tatva/contracts';
import type { CompilerFragmentsV9 } from './fragments';
import { cleanKeepList, keepListWords } from './keep-list';
import { isPersonalLabel, mentionsPersonal, personalFromReading } from './personal';
import { readingRoomKind, roomKindWords } from './room-kind';
import { mentionsSacred, sacredFromReading } from './sacred';
import { specRoomLogic } from './sections-v3';
import { asksFunctionChange } from './sections-v7';
import { fixedFromReadingV8, furnitureFromReadingV8 } from './sections-v8';

/**
 * AIA-6: the room compiler 9 names: the member's room type setting, else the room kind the reading
 * saw (`readingRoomKind`: its guess, confirmed or found by its furniture, such as a bed or a
 * projector screen) when that is not a low-confidence guess. Null when neither says.
 */
export function roomWordsV9(spec: GenerationSpec, reading: RoomReadingV3 | null): string | null {
  if (spec.room_type !== 'auto') return WORKSPACE_ROOM_TYPE_LABELS[spec.room_type].toLowerCase();
  const k = readingRoomKind(reading);
  if (!k || k.confidence === 'low') return null;
  return roomKindWords(k.kind);
}

/** v8's main furniture list without personal items (the personal rule names them). */
export function furnitureFromReadingV9(reading: RoomReadingV3 | null): string[] {
  return furnitureFromReadingV8(reading).filter((w) => !isPersonalLabel(w.replace(/^the /, '')));
}

/** Room logic lines that ask for new storage or fewer pieces: left out where furniture is kept. */
const KEEPS_FURNITURE_DROP: readonly RoomLogicKey[] = ['logic.storage', 'logic.compact'];

/**
 * AIA-6: the compiler 9 room logic. With room type Auto, the reading's room kind decides the room
 * (a seminar room or office has its own line; a bed makes a bedroom even when the guess was weak).
 * A bedroom read from the photo is "a bedroom", not a guest bedroom, and no bedroom line says
 * "nothing personal on display". In strict, the storage and compact lines (built-in storage, fewer
 * pieces) are left out because every piece stays; in flexible the storage line is left out (a piece
 * is replaced only by one of the same type).
 */
export function roomLogicV9(
  f: CompilerFragmentsV9,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
): string {
  let keys: (RoomLogicKey | 'room.office9')[];
  const kind = spec.room_type === 'auto' ? readingRoomKind(reading) : null;
  if (kind?.kind === 'office') {
    keys = [
      'room.office9',
      ...roomLogicKeys('auto', reading ? { ...reading, room_type_guess: null } : null),
    ];
  } else if (kind && reading) {
    keys = roomLogicKeys('auto', { ...reading, room_type_guess: kind.kind });
  } else keys = specRoomLogic(spec, reading);
  const drop: readonly string[] =
    spec.preservation === 'strict'
      ? KEEPS_FURNITURE_DROP
      : spec.preservation === 'flexible'
        ? ['logic.storage']
        : [];
  return keys
    .filter((k) => !drop.includes(k))
    .map((k) =>
      k === 'room.bedroom_guest'
        ? spec.room_type === 'bedroom_guest'
          ? f['room.bedroom_guest9']
          : f['room.bedroom9']
        : f[k],
    )
    .join(' ');
}

/**
 * The compiler v9 `preservation` section, built on v8. In order: the mode rule (strict: each piece
 * keeps its type, size and place and is only restyled, then v8's soft furnishing rule in fewer
 * words; flexible: a piece may be replaced only by one of the same type and footprint; conceptual:
 * as before); the framing rule; the function rule (conceptual: the room keeps its use, other pieces
 * may change type) with the room and, in strict and flexible, its furniture; the fixed-element rule
 * (v8's, in fewer words) and what the reading saw; the sacred and personal item rule (every mode;
 * one sentence for both unless the member's words name one, then v5's sacred rules and the personal
 * rules apart) with the objects the reading saw; the keep list (as v8).
 * `named: false` leaves out the reading's furniture and fixed-element lists (the compact form);
 * sacred and personal items are always named.
 */
export function preservationV9(
  f: CompilerFragmentsV9,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
  keepList: readonly string[] | null | undefined,
  o: { named?: boolean } = {},
): string {
  const named = o.named !== false;
  const mode = spec.preservation;
  const parts =
    mode === 'strict'
      ? [f['preservation.strict9'], f['preservation.soft9'], f['preservation.frame8']]
      : mode === 'flexible'
        ? [f['preservation.flexible9'], f['preservation.frame8']]
        : [f['preservation.conceptual'], f['preservation.frame8']];
  if (asksFunctionChange(spec.prompt_text)) parts.push(f['preservation.function.asked']);
  else {
    parts.push(
      mode === 'conceptual' ? f['preservation.function9.conceptual'] : f['preservation.function9'],
    );
    const room = roomWordsV9(spec, reading);
    if (room) parts.push(f['preservation.function.room9'].replace(/\{room\}/g, room));
    else if (!reading) parts.push(f['preservation.function.unknown']);
    const furniture = named && mode !== 'conceptual' ? furnitureFromReadingV9(reading) : [];
    if (furniture.length)
      parts.push(f['preservation.function.furniture'].replace('{items}', keepListWords(furniture)));
  }
  parts.push(
    mode === 'conceptual' ? f['preservation.fixed.conceptual'] : f['preservation.fixed.windows9'],
  );
  const fixed = named ? fixedFromReadingV8(reading) : [];
  if (fixed.length)
    parts.push(f['preservation.fixed.named8'].replace('{items}', keepListWords(fixed)));
  const personalAsked = mentionsPersonal(spec.prompt_text);
  const sacredAsked = mode !== 'strict' && mentionsSacred(spec.prompt_text);
  const sacred = sacredFromReading(reading);
  const personal = personalFromReading(reading);
  if (!personalAsked && !sacredAsked) {
    // One sentence for both (v5's sacred list and the personal list), then what the reading saw.
    parts.push(f['preservation.keepsakes9']);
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
