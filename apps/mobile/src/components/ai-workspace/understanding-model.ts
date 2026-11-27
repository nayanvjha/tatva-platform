/*
 * T2-4: "What Tatva understands" and "What Tatva needs to know" on the AI Redesign workspace.
 *
 * Every understanding line comes from the stored room reading (`WorkspaceReading.v3` with the
 * member's corrections applied, `applyReadingEdits`) through the shared word helpers in
 * `@tatva/contracts`. Nothing is invented: a thing the reading has no slot for (AC units, switch
 * points) is named as not read, the model's free text (`uncertainty_notes`) is never shown, and an
 * uncertain item carries its confidence word ("Partly visible", "Guessed"). No digit reaches the
 * screen. Phone only; no server change and no new payload field.
 */

import {
  READING_FIELDS,
  READING_FIELD_LABELS,
  READING_WALL_NAMES,
  applyReadingEdits,
  colourName,
  readingChips,
  readingWord,
  type FindingConfidence,
  type ReadingChip,
  type ReadingChipKind,
  type RoomReadingV3,
  type WorkspaceReading,
  type WorkspaceSettings,
} from '@tatva/contracts';
import { t } from './workspace-copy';

export type UnderstandGroupId =
  'room' | 'fixed' | 'furniture' | 'light' | 'materials' | 'colours' | 'limits';

/** One item in a group: a reading chip (it may open a correction) or a read-only fact. */
export interface UnderstandItem {
  id: string;
  label: string;
  level: FindingConfidence;
  edited: boolean;
  /** The reading chip behind this item, when it is one (its `edit` says whether it can change). */
  chip: ReadingChip | null;
}

export interface UnderstandGroup {
  id: UnderstandGroupId;
  items: UnderstandItem[];
  /** Plain sentences under the items (limits and things not read); never model text. */
  notes: string[];
}

const capital = (s: string) => (s.length > 0 ? s[0]!.toUpperCase() + s.slice(1) : s);
const listWords = (items: readonly string[]) =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

const CHIP_GROUP: Record<ReadingChipKind, UnderstandGroupId> = {
  room_type: 'room',
  space: 'room',
  camera: 'room',
  windows: 'fixed',
  doors: 'fixed',
  ceiling: 'fixed',
  furniture: 'furniture',
  light: 'light',
  wall: 'materials',
  floor: 'materials',
};

const fromChip = (chip: ReadingChip): UnderstandItem => ({
  id: chip.id,
  label: chip.label,
  level: chip.level,
  edited: chip.edited,
  chip,
});
const fact = (id: string, label: string, level: FindingConfidence): UnderstandItem => ({
  id,
  label,
  level,
  edited: false,
  chip: null,
});

const LIGHT_SOURCE_WORDS: Partial<Record<string, string>> = {
  ceiling_light: 'Ceiling light',
  pendant: 'Pendant light',
  lamp: 'Lamp',
  cove: 'Cove light',
};
const SURFACE_WORDS: Record<string, string> = {
  countertop: 'Countertop',
  furniture: 'Furniture',
  ceiling: 'Ceiling',
};

/** Pushes a fact unless an item with the same words is already in the list. */
function addFact(list: UnderstandItem[], item: UnderstandItem) {
  if (!list.some((x) => x.label.toLowerCase() === item.label.toLowerCase())) list.push(item);
}

/**
 * The understanding in groups, in a fixed order, from the reading with the member's corrections.
 * Empty groups are left out, except "What Tatva could not tell", which always says sizes are not
 * measured from a photo.
 */
export function understandingGroups(reading: WorkspaceReading): UnderstandGroup[] {
  const raw = reading.v3;
  if (!raw) return [];
  const v: RoomReadingV3 = applyReadingEdits(raw, reading.edits);
  const by = new Map<UnderstandGroupId, UnderstandGroup>();
  const group = (id: UnderstandGroupId) => {
    let g = by.get(id);
    if (!g) {
      g = { id, items: [], notes: [] };
      by.set(id, g);
    }
    return g;
  };
  // The order the groups read in.
  for (const id of [
    'room',
    'fixed',
    'furniture',
    'light',
    'materials',
    'colours',
    'limits',
  ] as const)
    group(id);

  for (const chip of readingChips(raw, reading.edits))
    group(CHIP_GROUP[chip.kind]).items.push(fromChip(chip));

  // Fixed features: the architectural features and the ceiling fittings the reading named.
  const fixed = group('fixed').items;
  for (const f of v.features)
    addFact(fixed, fact(`feature_${f.slug}`, capital(readingWord(f.slug)), f.confidence.level));
  for (const s of v.ceiling.fixtures)
    addFact(fixed, fact(`ceiling_${s}`, capital(readingWord(s)), v.ceiling.confidence.level));
  group('fixed').notes.push(t('ws.understand.not_read_services'));

  const furniture = group('furniture');
  if (!furniture.items.length) furniture.notes.push(t('ws.understand.no_furniture'));

  // Light: the fittings the reading saw (daylight is the direction chip already).
  const light = group('light').items;
  for (const s of v.lighting.sources) {
    const words = LIGHT_SOURCE_WORDS[s.kind];
    if (words) addFact(light, fact(`light_${s.kind}`, words, v.lighting.confidence.level));
  }

  // Materials: walls and floor are chips; other surfaces the reading named are facts.
  const materials = group('materials').items;
  for (const m of v.materials) {
    const surface = SURFACE_WORDS[m.surface];
    if (surface)
      addFact(
        materials,
        fact(
          `material_${m.surface}_${m.material}`,
          `${surface}: ${readingWord(m.material)}`,
          m.confidence.level,
        ),
      );
  }

  // Colours: the nearest plain name of each wall colour the reading gave, never the code.
  const colours = group('colours').items;
  for (const w of v.walls) {
    if (!w.colour) continue;
    addFact(
      colours,
      fact(
        `colour_${w.side}`,
        t('ws.understand.wall_colour', {
          wall: READING_WALL_NAMES[w.side],
          colour: colourName(w.colour),
        }),
        w.confidence.level,
      ),
    );
  }
  if (!colours.length) group('colours').notes.push(t('ws.understand.no_colours'));

  // What Tatva could not tell: areas guessed or partly visible, things hidden, and no sizes.
  const limits = group('limits').notes;
  const low = READING_FIELDS.filter((f) => v.field_confidence[f].level === 'low');
  const medium = READING_FIELDS.filter((f) => v.field_confidence[f].level === 'medium');
  if (low.length)
    limits.push(
      t('ws.understand.hard_to_see', { what: listWords(low.map((f) => READING_FIELD_LABELS[f])) }),
    );
  if (medium.length)
    limits.push(
      t('ws.understand.partly', { what: listWords(medium.map((f) => READING_FIELD_LABELS[f])) }),
    );
  for (const o of v.occlusions.slice(0, 2))
    limits.push(
      t('ws.understand.hidden', { what: readingWord(o.what), hides: readingWord(o.hides) }),
    );
  limits.push(t('ws.understand.no_sizes'));

  return [...by.values()].filter((g) => g.items.length > 0 || g.notes.length > 0);
}

// ---- What Tatva needs to know ---------------------------------------------------------------------

export type NeedQuestion = 'use' | 'change' | 'keep' | 'budget';

/** The keep sentence the "What must stay" question writes into the describe words. */
export function keepSentence(items: readonly string[]): string {
  return items.length
    ? t('ws.need.keep_sentence', { items: listWords(items.map(readingWord)) })
    : '';
}
/** Finds a keep sentence this screen wrote (so a new pick replaces it, never doubles it). */
const KEEP_RE = /\s*Keep unchanged from the photo: ([A-Za-z ,-]+)\./;
export function hasKeepSentence(prompt: string): boolean {
  return KEEP_RE.test(prompt);
}
/**
 * The pieces the keep sentence in the words names now (so the ticks always match what Generate
 * sends: an idea chip, Improve, Undo or typing that drops the sentence unticks them).
 */
export function keptInPrompt(prompt: string, choices: readonly string[]): string[] {
  const m = KEEP_RE.exec(prompt);
  if (!m) return [];
  const named = m[1]!.split(/, | and /).map((w) => w.trim().toLowerCase());
  return choices.filter((slug) => named.includes(readingWord(slug).toLowerCase()));
}
/**
 * The describe words with the keep sentence for `items` (the earlier one removed), or null when
 * the sentence would not fit inside the stored limit (the words are then left as they are).
 */
export function withKeepSentence(
  prompt: string,
  items: readonly string[],
  max: number,
): string | null {
  const base = prompt.replace(KEEP_RE, '').trimEnd();
  const s = keepSentence(items);
  const next = s ? (base ? `${base} ${s}` : s) : base;
  return next.length <= max ? next : null;
}

/**
 * The furniture the keep question offers: the pieces the Furniture group lists (with corrections,
 * most confident first, at most six, as `readingChips`).
 */
export function keepChoices(reading: WorkspaceReading | null | undefined): string[] {
  if (!reading?.v3) return [];
  const v = applyReadingEdits(reading.v3, reading.edits);
  const out: string[] = [];
  for (const f of [...v.furniture].sort((a, b) => b.confidence.score - a.confidence.score)) {
    if (out.length >= 6) break;
    if (!out.includes(f.category)) out.push(f.category);
  }
  return out;
}

/** Whether the room's use is genuinely open: no room type chosen and the reading is not sure. */
export function roomUseOpen(
  draft: WorkspaceSettings,
  reading: WorkspaceReading | null | undefined,
): boolean {
  if (draft.room_type && draft.room_type !== 'auto') return false;
  if (!reading?.v3) return false;
  // A correction wins, "Not sure" (null) included.
  const edited = reading.edits?.room_type;
  if (edited !== undefined) return edited === null || edited === 'other';
  const guess = reading.v3.room_type_guess;
  return !guess || guess === 'other' || reading.v3.field_confidence.room_type.level === 'low';
}

/**
 * The questions still open, in order. Each is left out once answered: a room type chosen (or a
 * sure reading), What stays chosen, a keep sentence already in the words (or nothing to keep), a
 * budget band saved. `budget` is undefined while the room options are unknown (never asked then).
 */
export function openQuestions(input: {
  draft: WorkspaceSettings;
  reading: WorkspaceReading | null | undefined;
  prompt: string;
  budget: { value: string | null } | undefined;
}): NeedQuestion[] {
  const out: NeedQuestion[] = [];
  if (roomUseOpen(input.draft, input.reading)) out.push('use');
  if (input.draft.preservation === undefined) out.push('change');
  if (keepChoices(input.reading).length > 0 && !hasKeepSentence(input.prompt)) out.push('keep');
  if (input.budget && input.budget.value === null) out.push('budget');
  return out;
}
