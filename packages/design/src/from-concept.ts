import type { FurnitureCategory, LibraryItem, RoomType } from '@tatva/contracts';
import { DEMO_LIBRARY } from './library';

/**
 * T2-7b: the chosen AI concept's furniture for "Plan this room in 3D". The concept names its pieces
 * only in words (the direction's `furniture_language`, the same lines the design report lists under
 * "changes"); it never carries a size. So each named piece is matched to a room designer category
 * by whole words and sized from the demo library templates (the bench templates are the bench
 * sizing engine's 3 ft and 4 ft options, TATVA-DOCS/27). None of these is a verified product size,
 * so every piece is labelled "estimated size". A line that names nothing the room designer can
 * place (screens, shelves, a jhoola) is listed as not placed, never forced into a category.
 * No new dimension is introduced here.
 */

export const CONCEPT_PIECES_MAX = 6;
export const ESTIMATED_SIZE_LABEL = 'estimated size';

/** Whole-word phrases per category (singular or plural), the earliest one in a line wins. */
const CATEGORY_WORDS: readonly [FurnitureCategory, string][] = [
  ['side_table', 'bedside tables?|side tables?|nightstands?|bedsides?'],
  ['coffee_table', 'coffee tables?|cent(?:re|er) tables?'],
  ['dresser', 'dressers?|dressing tables?|chests? of drawers'],
  ['desk', 'desks?|study tables?|writing tables?'],
  ['tv_unit', 'tv units?|tv consoles?|media units?'],
  ['wardrobe', 'wardrobes?|almirahs?|cupboards?'],
  ['bed', 'beds?|headboards?'],
  ['sofa', 'sofas?|couch(?:es)?|settees?|sectionals?'],
  ['bench', 'bench(?:es)?'],
  ['chair', 'armchairs?|chairs?'],
  ['rug', 'rugs?|carpets?|dhurr?ies?|durries?'],
];

const BEDROOM: readonly FurnitureCategory[] = [
  'bed',
  'wardrobe',
  'side_table',
  'dresser',
  'desk',
  'chair',
  'bench',
  'rug',
];
const LIVING: readonly FurnitureCategory[] = [
  'sofa',
  'coffee_table',
  'tv_unit',
  'chair',
  'bench',
  'side_table',
  'rug',
];

/** Which categories make sense in a room ("low platform bed or low sofa" is a sofa in a living room). */
const ROOM_CATEGORIES: Partial<Record<RoomType, readonly FurnitureCategory[]>> = {
  bedroom: BEDROOM,
  master_bedroom: BEDROOM,
  kids_bedroom: BEDROOM,
  living: LIVING,
  study: ['desk', 'chair', 'side_table', 'bench', 'rug', 'sofa'],
  dining: ['chair', 'bench', 'rug', 'side_table'],
};

export interface ConceptPiece {
  /** Scene object id of the piece (`concept-0`); never a reading ref (`furniture-0`). */
  ref: string;
  /** The concept's own words for it, capitalised (at most 60 characters). */
  phrase: string;
  category: FurnitureCategory | null;
  /** The demo template that sizes it; null when nothing in the library fits the category. */
  item: LibraryItem | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function clip(s: string, max: number): string {
  const t = s.trim().replace(/\s+/g, ' ');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '');
}

/** The first category a line names that suits the room, by position in the line; else null. */
export function conceptCategory(line: string, room: RoomType | null): FurnitureCategory | null {
  const allowed = room ? ROOM_CATEGORIES[room] : undefined;
  const text = line.toLowerCase();
  let best: { at: number; category: FurnitureCategory } | null = null;
  for (const [category, words] of CATEGORY_WORDS) {
    if (allowed && !allowed.includes(category)) continue;
    const m = new RegExp(`\\b(?:${words})\\b`).exec(text);
    if (m && (best === null || m.index < best.at)) best = { at: m.index, category };
  }
  return best?.category ?? null;
}

/** The demo template for a category: one that lists the concept's style first, else the first. */
export function templateFor(
  category: FurnitureCategory,
  styleSlug: string | null,
  library: readonly LibraryItem[] = DEMO_LIBRARY,
): LibraryItem | null {
  const all = library.filter((l) => l.category === category);
  const styled = styleSlug ? all.find((l) => l.styles.includes(styleSlug)) : undefined;
  return styled ?? all[0] ?? null;
}

/**
 * The concept's pieces in its own order: one per category (a second "bed" line is not a second
 * bed), at most `CONCEPT_PIECES_MAX`. Lines naming no placeable category come back with a null
 * category so the phone can say they were not placed.
 */
export function conceptPieces(
  lines: readonly string[],
  room: RoomType | null,
  styleSlug: string | null,
  library: readonly LibraryItem[] = DEMO_LIBRARY,
): ConceptPiece[] {
  const out: ConceptPiece[] = [];
  const seen = new Set<FurnitureCategory>();
  for (const raw of lines) {
    if (out.length >= CONCEPT_PIECES_MAX) break;
    const line = raw.trim();
    if (!line) continue;
    const category = conceptCategory(line, room);
    if (category && seen.has(category)) continue;
    if (category) seen.add(category);
    out.push({
      ref: `concept-${out.length}`,
      phrase: clip(cap(line), 60),
      category,
      item: category ? templateFor(category, styleSlug, library) : null,
    });
  }
  return out;
}

/** The room designer label of a placed piece: its words, then "estimated size" (at most 80). */
export function conceptLabel(piece: Pick<ConceptPiece, 'phrase'>): string {
  return `${clip(piece.phrase, 62)}, ${ESTIMATED_SIZE_LABEL}`;
}
