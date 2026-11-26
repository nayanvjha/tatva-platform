import { READING_ROOM_LABELS, type RoomReadingV3, type RoomType } from '@tatva/contracts';

/**
 * AIA-6: what kind of room the reading saw, for compiler 9, the AIA-6 Auto styles and the design
 * report. The reading's own guess (`room_type_guess` with `field_confidence.room_type`) comes first;
 * its furniture can confirm a weak guess or name a room the guess list has no word for:
 * - a bed or cot (any confidence) confirms a bedroom guess of low confidence;
 * - a bed or cot seen with medium or high confidence makes a room with no usable guess a bedroom;
 * - a projector screen, whiteboard, podium or conference table (and no bed), or two or more desks
 *   with a monitor (and no bed), is an `office` (an office, seminar room or classroom), which the
 *   reading's room types do not have.
 * `confidence` is the reading's level for its own guess, `medium` when the furniture decides.
 * Null when nothing is known (no reading, or a guess of `other` with nothing to go on).
 */
export type RoomKind = RoomType | 'office';

export interface ReadingRoomKind {
  kind: RoomKind;
  confidence: 'high' | 'medium' | 'low';
  source: 'reading' | 'furniture';
}

const BEDROOMS: readonly RoomType[] = ['bedroom', 'master_bedroom', 'kids_bedroom'];
const tokens = (slug: string) => slug.toLowerCase().split(/[^a-z0-9]+/);
const has = (slug: string, words: readonly string[]) => tokens(slug).some((t) => words.includes(t));

/** Whether a furniture slug is a bed or a cot ("bed", "folding-bed", "bed-frame", "cot"). */
export function isBedSlug(slug: string): boolean {
  return (
    has(slug, ['bed', 'cot', 'diwan', 'divan', 'bunk']) &&
    !has(slug, ['side', 'sheet', 'cover', 'spread', 'linen', 'lamp', 'table', 'rail'])
  );
}
/** Whether a furniture slug is a desk or a work table. */
export function isDeskSlug(slug: string): boolean {
  const t = tokens(slug);
  return t.includes('desk') || (t.includes('computer') && t.includes('table'));
}
const OFFICE_ONLY = ['projector', 'whiteboard', 'blackboard', 'podium', 'lectern', 'conference'];

export function readingRoomKind(reading: RoomReadingV3 | null | undefined): ReadingRoomKind | null {
  if (!reading) return null;
  const guess = reading.room_type_guess;
  const level = reading.field_confidence.room_type.level;
  const furniture = reading.furniture;
  const sure = furniture.filter((f) => f.confidence.level !== 'low');
  const anyBed = furniture.some((f) => isBedSlug(f.category));
  const sureBed = sure.some((f) => isBedSlug(f.category));
  const office =
    !anyBed &&
    (sure.some((f) => has(f.category, OFFICE_ONLY)) ||
      (sure.filter((f) => isDeskSlug(f.category)).length >= 2 &&
        sure.some((f) => has(f.category, ['monitor', 'computer']))));
  if (guess && guess !== 'other' && level !== 'low')
    return { kind: guess, confidence: level, source: 'reading' };
  if (guess && BEDROOMS.includes(guess) && anyBed)
    return { kind: guess, confidence: 'medium', source: 'furniture' };
  if (office) return { kind: 'office', confidence: 'medium', source: 'furniture' };
  if (sureBed) return { kind: 'bedroom', confidence: 'medium', source: 'furniture' };
  if (guess && guess !== 'other') return { kind: guess, confidence: level, source: 'reading' };
  return null;
}

/** The plain words for a room kind ("bedroom", "seminar room or office"). */
export function roomKindWords(kind: RoomKind): string {
  return kind === 'office' ? 'seminar room or office' : READING_ROOM_LABELS[kind];
}

/** Whether the reading saw a desk or work table (not a low-confidence one). */
export function readingHasDesk(reading: RoomReadingV3 | null | undefined): boolean {
  return !!reading?.furniture.some((f) => f.confidence.level !== 'low' && isDeskSlug(f.category));
}
