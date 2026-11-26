import {
  COLOUR_NAMES,
  STYLE_SPECS,
  WORKSPACE_ROOM_TYPE_LABELS,
  colourName,
  styleSpec,
  type ConceptDirection,
  type ExplanationLine,
  type ReferenceAnalysis,
  type RoomLogicKey,
  type SpecPreferences,
  type StyleSpec,
  type WorkspaceRoomType,
} from '@tatva/contracts';
import { ROOM_LOGIC_TEXT } from './fragments';

/**
 * ARD 07 (task 10): "Why this design" lines are kept only when they are grounded: every cite
 * resolves to a present, non-empty field, and every material, colour or furniture word from
 * Tatva's vocabularies found in the text appears in a cited field. Other words are not checked.
 */

const words = (slug: string) => slug.replace(/[_-]+/g, ' ').trim().toLowerCase();

/** The seed 007 material tags (the taxonomy vocabulary). */
const TAG_MATERIALS = [
  'oak',
  'walnut',
  'teak',
  'brass',
  'cane',
  'concrete',
  'granite',
  'laminate',
  'marble',
  'terracotta',
  'terrazzo',
  'veneer',
];
const EXTRA_MATERIALS = [
  'linen',
  'jute',
  'wool',
  'cotton',
  'stone',
  'plaster',
  'sheesham',
  'rattan',
  'bamboo',
  'velvet',
  'leather',
  'glass',
  'steel',
  'iron',
  'brick',
  'wood',
  'tile',
  'silk',
  'ceramic',
  'cork',
];
/** The seed 007 furniture tags plus common furniture words. */
const FURNITURE = [
  'armchair',
  'bar stool',
  'bed',
  'bench',
  'bookshelf',
  'coffee table',
  'console',
  'crockery unit',
  'dining chair',
  'dining table',
  'dresser',
  'headboard',
  'mandir unit',
  'sectional',
  'shoe cabinet',
  'side table',
  'sofa',
  'study desk',
  'tv unit',
  'wardrobe',
  'chair',
  'table',
  'rug',
  'lamp',
  'cabinet',
  'shelf',
  'desk',
  'stool',
  'swing',
  'jhoola',
  'diwan',
  'sideboard',
  'pendant',
];
const COLOUR_WORDS_EXCLUDED = new Set([
  'light',
  'dark',
  'burnt',
  'dusty',
  'slate',
  'sky',
  'leaf',
  'forest',
  'moss',
  'teak',
  'walnut',
]);

function vocabulary(): string[] {
  const set = new Set<string>();
  for (const m of [...TAG_MATERIALS, ...EXTRA_MATERIALS]) set.add(m);
  for (const s of STYLE_SPECS) for (const m of [...s.materials, ...s.textures]) set.add(words(m));
  for (const f of FURNITURE) set.add(f);
  for (const c of COLOUR_NAMES) {
    set.add(c.name);
    for (const w of c.name.split(' ')) if (!COLOUR_WORDS_EXCLUDED.has(w)) set.add(w);
  }
  // Longest first, so "coffee table" is matched before "table".
  return [...set].sort((a, b) => b.length - a.length);
}
const VOCAB = vocabulary();

const termRe = (t: string) =>
  new RegExp(
    `\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?:s|es)?\\b`,
    'i',
  );

/** The vocabulary words a text uses (each counted once; parts of a longer match are skipped). */
export function vocabularyIn(text: string): string[] {
  let rest = text.toLowerCase();
  const found: string[] = [];
  for (const t of VOCAB) {
    const re = termRe(t);
    if (re.test(rest)) {
      found.push(t);
      rest = rest.replace(new RegExp(re.source, 'gi'), ' ');
    }
  }
  return found;
}

export interface GroundingContext {
  direction: ConceptDirection | undefined;
  style: StyleSpec | null;
  preferences: SpecPreferences | null | undefined;
  roomLogicKeys: readonly RoomLogicKey[];
  /** ARD 08: the usable references' readings in role order (`reference[n].*`). */
  references?: readonly ReferenceAnalysis[];
}

const valueText = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(valueText).join(' ; ');
  if (typeof v === 'string')
    return /^#[0-9a-f]{6}$/i.test(v) ? `${v} ${colourName(v)}` : words(v) + ' ' + v.toLowerCase();
  if (typeof v === 'object') return Object.values(v).map(valueText).join(' ; ');
  return typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
};

const present = (v: unknown) =>
  v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);

/** The text a cite path points at, or null when it does not resolve to a present field. */
export function resolveCite(path: string, ctx: GroundingContext): string | null {
  const m =
    /^(direction|style|room|preferences|reference\[([0-2])\])(?:\.([a-z_]+)(?:\[([0-9])\])?)?$/.exec(
      path,
    );
  if (!m) return null;
  const [, rootRaw, refIndex, field, index] = m;
  const root = refIndex !== undefined ? 'reference' : rootRaw;
  if (root === 'room') {
    if (!field) return null;
    const key = ctx.roomLogicKeys.find((k) => k === `logic.${field}` || k === `room.${field}`);
    return key ? ROOM_LOGIC_TEXT[key].toLowerCase() : null;
  }
  const base: unknown =
    root === 'reference'
      ? ctx.references?.[Number(refIndex)]
      : root === 'direction'
        ? ctx.direction
        : root === 'style'
          ? ctx.style
          : ctx.preferences;
  // ARD 08: a reference's own notes are never grounds for a line.
  if (root === 'reference' && field === 'notes') return null;
  if (!present(base)) return null;
  if (!field) return valueText(base);
  let v = (base as Record<string, unknown>)[field];
  if (index !== undefined) v = Array.isArray(v) ? v[Number(index)] : undefined;
  return present(v) ? valueText(v) : null;
}

/** Whether one line is grounded in its cites. */
export function lineGrounded(line: ExplanationLine, ctx: GroundingContext): boolean {
  const texts = line.cites.map((c) => resolveCite(c, ctx));
  if (texts.some((t) => t === null)) return false;
  const cited = texts.join(' ; ');
  return vocabularyIn(line.text).every((t) => termRe(t).test(cited));
}

/** A grounded line built from the direction, for when every line was removed. */
export function templateLine(
  direction: ConceptDirection | undefined,
  style: StyleSpec | null,
  roomType: WorkspaceRoomType,
): ExplanationLine {
  const room = roomType === 'auto' ? 'room' : WORKSPACE_ROOM_TYPE_LABELS[roomType].toLowerCase();
  const name = style?.display_name ?? direction?.label ?? 'this';
  const mats = (direction?.materials ?? []).slice(0, 2).map(words);
  if (mats.length === 2) {
    const text = `${cap(mats[0]!)} and ${mats[1]} bring the ${name} palette into your ${room}.`;
    return { text: text.slice(0, 160), cites: ['direction.materials'] };
  }
  return {
    text: `The ${name} direction, made for your ${room}.`.slice(0, 160),
    cites: ['direction'],
  };
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/**
 * Keeps the grounded lines (at most four). When none remain, one template line is returned.
 * `removed` counts the lines dropped (logged as the `explain` event, outcome `removed:n`).
 */
export function groundExplanation(
  direction: ConceptDirection | undefined,
  spec: StyleSpec | null,
  preferences: SpecPreferences | null | undefined,
  roomLogicKeys: readonly RoomLogicKey[],
  lines: readonly ExplanationLine[],
  roomType: WorkspaceRoomType = 'auto',
  references: readonly ReferenceAnalysis[] = [],
): { lines: ExplanationLine[]; removed: number } {
  const ctx: GroundingContext = {
    direction,
    style: spec ?? styleSpec(direction?.style_slug ?? null),
    preferences,
    roomLogicKeys,
    references,
  };
  const kept = lines.filter((l) => lineGrounded(l, ctx)).slice(0, 4);
  const removed = lines.length - kept.length;
  if (kept.length === 0) return { lines: [templateLine(direction, ctx.style, roomType)], removed };
  return { lines: kept, removed };
}
