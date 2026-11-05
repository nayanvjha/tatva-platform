/**
 * Ideas search chip extraction (MB-5, prompt 06 section 7; 21/08 B.3 step 2). A pure function: the
 * caller passes the dictionaries (active styles, categories, localities, tags with their synonyms)
 * and the room synonyms come from `rooms.ts`. No model, no I/O. The result says which words became
 * chips (filters) and which words are left for trigram matching.
 *
 * Rules (decisions D-MB5-02 to D-MB5-05):
 * - Phrases are compared in one form: lower case, hyphens and underscores as spaces, apostrophes
 *   dropped, single spaces. The text is scanned left to right, longest phrase first (three words,
 *   then two, then one).
 * - One phrase that means several things resolves by kind priority: room, style, trade, area, then
 *   the tag kinds. "mandir" is the pooja room, not the mandir unit.
 * - A chip appears once ("sagwan teak" is teak once). Caps follow the feed filters: 13 rooms, 2
 *   styles, 1 trade, 5 areas; a phrase past its cap goes back to the text, so nothing is dropped.
 * - Tag chips (material, furniture, lighting, feature, theme, colour family) do not filter, because
 *   no photo carries confirmed tags yet (A2.2 row 5); their canonical names join the text match.
 * - Small joining words ("in", "with", "and") are not searched for on their own.
 */
import { ROOM_LABEL, ROOM_SYNONYMS, type RoomLabelKey } from './rooms';

export type ChipKind =
  | 'room'
  | 'style'
  | 'trade'
  | 'area'
  | 'material'
  | 'furniture'
  | 'lighting'
  | 'feature'
  | 'theme'
  | 'colour_family';

export interface SearchChip {
  kind: ChipKind;
  slug: string;
  label: string;
  source: 'exact' | 'synonym';
}

export interface DictionaryEntry {
  kind: Exclude<ChipKind, 'room'>;
  slug: string;
  name: string;
  /** Extra words for the same thing (`tag_synonyms.term`). */
  synonyms?: readonly string[];
}

export interface ChipExtraction {
  chips: SearchChip[];
  /** Words that matched nothing, normalised, joining words removed. */
  residual: string;
  /** What the trigram match searches for: the residual plus the canonical names of tag chips. */
  text: string;
  rooms: RoomLabelKey[];
  styles: string[];
  category: string | null;
  localities: string[];
}

export const SEARCH_CAPS = { rooms: 13, styles: 2, trades: 1, areas: 5, chips: 12 } as const;

// ---------------------------------------------------------------------------------------------
// Chip keys (Track C Part 4, D-TC-61): a chip travels as `{ kind, slug }` and is stored or sent in
// events as `kind:slug`. The pattern refuses digits-only values, phone numbers, emails, URLs and
// free text: every key needs a known kind, a colon and a lower-case slug.
// ---------------------------------------------------------------------------------------------

export const CHIP_KINDS: readonly ChipKind[] = [
  'room',
  'style',
  'trade',
  'area',
  'material',
  'furniture',
  'lighting',
  'feature',
  'theme',
  'colour_family',
];

/** A chip as the app sends it and the server re-validates it (no label, no source). */
export interface ChipRef {
  kind: ChipKind;
  slug: string;
}

export const CHIP_SLUG_PATTERN = /^[a-z0-9]+([_-][a-z0-9]+)*$/;
export const CHIP_SLUG_MAX = 50;
export const CHIP_KEY_PATTERN =
  /^(room|style|trade|area|material|furniture|lighting|feature|theme|colour_family):[a-z0-9]+([_-][a-z0-9]+)*$/;
export const CHIP_KEY_MAX = 60;

/** `kind:slug`. */
export function chipKey(chip: ChipRef): string {
  return `${chip.kind}:${chip.slug}`;
}

/** True for a well-formed chip key (it may still name nothing in the dictionary). */
export function isChipKey(key: string): boolean {
  return key.length <= CHIP_KEY_MAX && CHIP_KEY_PATTERN.test(key);
}

/** The chip a key names, or null when the key is malformed. */
export function parseChipKey(key: string): ChipRef | null {
  if (!isChipKey(key)) return null;
  const at = key.indexOf(':');
  return { kind: key.slice(0, at) as ChipKind, slug: key.slice(at + 1) };
}

const PRIORITY: Record<ChipKind, number> = {
  room: 0,
  style: 1,
  trade: 2,
  area: 3,
  material: 4,
  furniture: 5,
  lighting: 6,
  feature: 7,
  theme: 8,
  colour_family: 9,
};

const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'the',
  'in',
  'with',
  'for',
  'of',
  'to',
  'my',
  'on',
  'or',
  'ideas',
  'idea',
]);

const MAX_WORDS = 3;

/** The one form phrases are compared in. */
export function phraseForm(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[-_/,.;:!?()"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Candidate {
  chip: SearchChip;
  /** For tag chips: the canonical name added to the text match. */
  textName: string | null;
}

/** Builds the phrase lookup once per dictionary set; callers may cache it. */
export function buildSearchDictionary(
  entries: readonly DictionaryEntry[],
): Map<string, Candidate[]> {
  const map = new Map<string, Candidate[]>();
  const add = (phrase: string, c: Candidate) => {
    const key = phraseForm(phrase);
    if (!key || key.split(' ').length > MAX_WORDS) return;
    const list = map.get(key) ?? [];
    if (!list.some((x) => x.chip.kind === c.chip.kind && x.chip.slug === c.chip.slug)) list.push(c);
    list.sort((a, b) => PRIORITY[a.chip.kind] - PRIORITY[b.chip.kind]);
    map.set(key, list);
  };
  for (const [key, words] of Object.entries(ROOM_SYNONYMS) as [RoomLabelKey, readonly string[]][]) {
    const label = ROOM_LABEL[key];
    add(label, { chip: { kind: 'room', slug: key, label, source: 'exact' }, textName: null });
    for (const w of words) {
      const exact = phraseForm(w) === phraseForm(label);
      add(w, {
        chip: { kind: 'room', slug: key, label, source: exact ? 'exact' : 'synonym' },
        textName: null,
      });
    }
  }
  const isTag = (k: ChipKind) => PRIORITY[k] >= PRIORITY.material;
  for (const e of entries) {
    const textName = isTag(e.kind) ? phraseForm(e.name) : null;
    add(e.name, { chip: { kind: e.kind, slug: e.slug, label: e.name, source: 'exact' }, textName });
    add(e.slug, { chip: { kind: e.kind, slug: e.slug, label: e.name, source: 'exact' }, textName });
    for (const s of e.synonyms ?? []) {
      add(s, { chip: { kind: e.kind, slug: e.slug, label: e.name, source: 'synonym' }, textName });
    }
  }
  return map;
}

/**
 * Every chip a dictionary can produce, by key (`kind:slug`), with its canonical label (Track C Part
 * 4, D-TC-61): how the server re-validates chips the app sends. A chip absent here is unknown or
 * inactive and is dropped.
 */
export function dictionaryChips(dictionary: Map<string, Candidate[]>): Map<string, SearchChip> {
  const out = new Map<string, SearchChip>();
  for (const cands of dictionary.values()) {
    for (const { chip } of cands) {
      const key = `${chip.kind}:${chip.slug}`;
      if (!out.has(key)) out.set(key, { ...chip, source: 'exact' });
    }
  }
  return out;
}

/** Splits normalised search text into chips and the text left for trigram matching. */
export function extractChips(text: string, dictionary: Map<string, Candidate[]>): ChipExtraction {
  const words = phraseForm(text).split(' ').filter(Boolean);
  const out: ChipExtraction = {
    chips: [],
    residual: '',
    text: '',
    rooms: [],
    styles: [],
    category: null,
    localities: [],
  };
  const residual: string[] = [];
  const textNames: string[] = [];
  const has = (kind: ChipKind, slug: string) =>
    out.chips.some((c) => c.kind === kind && c.slug === slug);
  let i = 0;
  while (i < words.length) {
    let matched = false;
    for (let n = Math.min(MAX_WORDS, words.length - i); n >= 1; n--) {
      const phrase = words.slice(i, i + n).join(' ');
      const cands = dictionary.get(phrase);
      if (!cands) continue;
      const chosen = cands.find((c) => accept(c.chip)) ?? null;
      if (chosen) {
        if (!has(chosen.chip.kind, chosen.chip.slug)) {
          if (out.chips.length < SEARCH_CAPS.chips) {
            out.chips.push(chosen.chip);
            apply(chosen);
          } else {
            residual.push(phrase);
          }
        }
      } else {
        // Every meaning is past its cap: the words go back to the text match.
        residual.push(phrase);
      }
      i += n;
      matched = true;
      break;
    }
    if (!matched) {
      residual.push(words[i]!);
      i += 1;
    }
  }

  function accept(chip: SearchChip): boolean {
    if (has(chip.kind, chip.slug)) return true;
    switch (chip.kind) {
      case 'room':
        return out.rooms.length < SEARCH_CAPS.rooms;
      case 'style':
        return out.styles.length < SEARCH_CAPS.styles;
      case 'trade':
        return out.category === null;
      case 'area':
        return out.localities.length < SEARCH_CAPS.areas;
      default:
        return true;
    }
  }

  function apply(c: Candidate): void {
    const { kind, slug } = c.chip;
    if (kind === 'room') out.rooms.push(slug as RoomLabelKey);
    else if (kind === 'style') out.styles.push(slug);
    else if (kind === 'trade') out.category = slug;
    else if (kind === 'area') out.localities.push(slug);
    else if (c.textName) textNames.push(c.textName);
  }

  const kept = residual.filter((w) => !STOPWORDS.has(w) && !(w.length === 1 && !/[0-9]/.test(w)));
  out.residual = kept.join(' ').slice(0, 100);
  out.text = [...kept, ...textNames].join(' ').slice(0, 100).trim();
  return out;
}
