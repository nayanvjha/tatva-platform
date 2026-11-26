import { readingWord, type OpeningV3, type RoomReadingV3 } from '@tatva/contracts';
import { isPersonalLabel } from './personal';
import { isSacredLabel } from './sacred';

/**
 * AIA-7 (compiler v10): the doors a room reading saw, named so the image model keeps each one as it
 * is. On staging c9 still turned a flush laminate door into a panelled door, because the prompt
 * named the door only generically ("the door"). The reading's v3 `doors` carry a wall, a side and
 * a `covering` slug (for example `laminate-marble-pattern`).
 */

const WALL_WORDS: Record<OpeningV3['wall'], string | null> = {
  left: 'on the left wall',
  back: 'on the back wall',
  right: 'on the right wall',
  front: 'on the front wall',
  unclear: null,
};
const SIDE_WORDS: Record<OpeningV3['horizontal'], string> = {
  left: 'at the left',
  centre: 'in the middle',
  right: 'at the right',
};

/** A finish slug as words: "laminate-marble-pattern" gives "laminate marble-pattern". */
export function coveringWords(slug: string): string {
  return readingWord(slug)
    .toLowerCase()
    .replace(/\b(\w+) (pattern|print|effect|look|finish)\b/g, '$1-$2')
    .trim();
}

/** Words that already end in a surface noun need no "covering" after them. */
const SURFACE_END_RE =
  /\b(?:covering|finish|face|laminate|veneer|paint|cladding|polish|sheet|panel|panels|glass|wood|teak|steel|aluminium|pvc|mica|sunmica|curtain|curtains)$/;

/** Which door kinds are named with their face: hinged doors and balcony doors (not archways). */
const NAMED_DOOR_KINDS: readonly OpeningV3['kind'][] = ['door', 'balcony_door'];

/**
 * The doors the reading saw, as plain words, most confident first, at most `max` (default 2):
 * "the door on the back wall at the right, with its laminate marble-pattern covering", or, with no
 * covering known, "the door on the right wall at the left, with its present face and style".
 * `faces: false` (conceptual mode, where a door may be refinished) leaves out the covering words.
 * Every confidence is used: a door the reading half saw is still worth keeping. Two doors with the
 * same words are named once.
 */
export function doorsFromReading(
  reading: RoomReadingV3 | null | undefined,
  o: { faces?: boolean; max?: number } = {},
): string[] {
  if (!reading) return [];
  const faces = o.faces !== false;
  const max = o.max ?? 2;
  const out: string[] = [];
  const doors = reading.doors
    .filter((d) => NAMED_DOOR_KINDS.includes(d.kind))
    .sort((a, b) => b.confidence.score - a.confidence.score);
  for (const d of doors) {
    const where = [WALL_WORDS[d.wall], SIDE_WORDS[d.horizontal]].filter(Boolean).join(' ');
    const name = `the ${d.kind === 'balcony_door' ? 'balcony door' : 'door'}${where ? ` ${where}` : ''}`;
    let face = '';
    if (faces) {
      const words = d.covering ? coveringWords(d.covering) : '';
      face = words
        ? `, with its ${words}${SURFACE_END_RE.test(words) ? '' : ' covering'}`
        : ', with its present face and style';
    }
    const w = `${name}${face}`;
    if (!out.includes(w)) out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

/** Door words joined for one sentence: with "; " because a door's own words hold a comma. */
export function doorListWords(items: readonly string[]): string {
  return items.join('; ');
}

/**
 * Small wall-mounted or hanging items: mirrors, wall clocks, wall shelves, hooks, hanging rails and
 * hangers, switchboards and sockets. A mirror or shelf that is part of a larger piece (a dressing
 * table, a wardrobe, a cabinet, a stand) is furniture, not a wall item; a curtain rail goes with
 * the curtains (the soft furnishing rule); sacred and personal items keep their own rules.
 */
const WALL_ITEM_RE =
  /(^|-)(mirror|mirrors|clock|clocks|shelf|shelves|hook|hooks|rail|rails|hanger|hangers|peg|pegs|switchboard|switchboards|switch|switches|socket|sockets)(-|$)/;
const NOT_WALL_ITEM_RE =
  /(^|-)(dressing|wardrobe|almirah|table|cabinet|cupboard|stand|curtain|bed|book|bookshelf|shoe|floor|standing|kitchen|rack)(-|$)/;

/** Whether a reading slug names a small wall-mounted or hanging item (see `WALL_ITEM_RE`). */
export function isWallItemLabel(slug: string | null | undefined): boolean {
  if (!slug) return false;
  const s = slug.toLowerCase().replace(/[_\s]+/g, '-');
  if (!WALL_ITEM_RE.test(s) || NOT_WALL_ITEM_RE.test(s)) return false;
  return !isSacredLabel(s) && !isPersonalLabel(s);
}

/**
 * The small wall-mounted and hanging items the reading saw, at any confidence (the staging reading
 * saw the wall mirror only with low confidence, and c9 strict removed it), as plain words ("the
 * wall mirror"), at most four. From the furniture list, then what hides what and the relationships.
 */
export function wallItemsFromReading(reading: RoomReadingV3 | null | undefined): string[] {
  if (!reading) return [];
  const out: string[] = [];
  const add = (slug: string | null | undefined) => {
    if (!slug || !isWallItemLabel(slug)) return;
    const w = `the ${readingWord(slug).toLowerCase()}`;
    if (!out.includes(w) && out.length < 4) out.push(w);
  };
  for (const f of [...reading.furniture].sort((a, b) => b.confidence.score - a.confidence.score))
    add(f.category);
  for (const o of reading.occlusions) {
    add(o.what);
    add(o.hides);
  }
  for (const r of reading.relationships) {
    add(r.subject);
    add(r.object);
  }
  return out;
}
