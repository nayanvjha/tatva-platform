import {
  STYLE_SPECS,
  styleSpec,
  type ConceptDesign,
  type ExplanationLine,
  type GenerationSpec,
  type RoomLogicKey,
  type RoomReadingV3,
  type StyleSpec,
} from '@tatva/contracts';
import { resolveAutoStyles, resolveAutoStylesV2 } from './auto-styles';
import { groundExplanation } from './explain';
import { choiceSentences } from './sections';
import { specRoomLogic } from './sections-v3';

/** Code-owned directions for a style without a spec (ARD 06 fallback, unchanged). */
export const CONTROL_DIRECTIONS: Omit<ConceptDesign, 'index' | 'why'>[] = [
  {
    label: 'Warm Natural',
    style_slug: null,
    palette: ['#efe6d8', '#c9a27a', '#6f4e37', '#3f4a3c'],
    materials: ['teak', 'cane', 'linen'],
    furniture_language: ['low wooden seating with soft cushions'],
    lighting: ['warm lamps and daylight'],
  },
  {
    label: 'Light and Airy',
    style_slug: null,
    palette: ['#ffffff', '#e8ecee', '#a7b4b8'],
    materials: ['white-oak', 'cotton', 'plaster'],
    furniture_language: ['slim frames with pale upholstery'],
    lighting: ['bright daylight with a soft pendant'],
  },
  {
    label: 'Earthy Indian',
    style_slug: null,
    palette: ['#e9d8b8', '#b5652b', '#7a3e1d', '#2f5d50'],
    materials: ['terracotta', 'sheesham', 'jute'],
    furniture_language: ['carved wood with handloom textiles'],
    lighting: ['brass lamps with warm light'],
  },
  {
    label: 'Calm Modern',
    style_slug: null,
    palette: ['#f2f0ec', '#8c8f91', '#2e3a40'],
    materials: ['stone', 'walnut', 'wool'],
    furniture_language: ['clean lines and few pieces'],
    lighting: ['hidden cove light and one floor lamp'],
  },
];

const MOOD_ORDER: Record<string, number[]> = {
  warm_neutrals: [0, 3, 2, 1],
  cool_neutrals: [1, 3, 0, 2],
  earthy: [2, 0, 3, 1],
  light_airy: [1, 0, 3, 2],
  deep_moody: [3, 2, 0, 1],
  bold_accents: [2, 3, 0, 1],
};

/** ARD 06 behaviour, why lines as cited lines: for a style row without a spec. */
export function legacyControlDirections(
  base: GenerationSpec,
  styleName: string | null,
): ConceptDesign[] {
  const order = MOOD_ORDER[base.colour_mood] ?? [0, 1, 2, 3];
  const choices = choiceSentences(base).slice(0, 2).join(' ');
  return order.slice(0, base.concepts).map((k, i) => {
    const d = CONTROL_DIRECTIONS[k]!;
    const why: ExplanationLine[] = [
      {
        text: styleName
          ? `A ${d.label.toLowerCase()} take on ${styleName}, from your choices.`
          : `A ${d.label.toLowerCase()} direction, made from your choices.`,
        cites: ['direction'],
      },
      ...(choices ? [{ text: choices.slice(0, 160), cites: ['direction'] }] : []),
    ];
    return { ...d, index: i + 1, why };
  });
}

const VARIANT = ['', 'Light', 'Deep', 'Calm'];
const words = (slug: string) => slug.replace(/[_-]+/g, ' ').trim();
const rotate = <T>(a: readonly T[], n: number) => a.map((_, i) => a[(i + n) % a.length]!);

/** Short reasons for the room logic a concept follows (cited as `room.<x>`). */
const ROOM_WHY: Partial<Record<RoomLogicKey, string>> = {
  'logic.storage': 'Built-in and vertical storage keeps the floor clear.',
  'logic.circulation': 'A clear path from the door to the window is kept.',
  'logic.ventilation': 'Windows and ventilators stay open for fresh air.',
  'logic.compact': 'Fewer, lighter pieces help a compact room feel larger.',
  'room.pooja': 'A calm pooja corner with soft warm light and no clutter.',
  'room.balcony': 'Weather-tolerant finishes and plants suit an open balcony.',
  'room.utility': 'Water-tolerant finishes and closed storage suit a utility area.',
  'room.multi_purpose': 'Furniture that converts lets the room do more than one job.',
};

/** One direction from a style spec (variant 0 is the spec itself; others rotate its parts). */
export function directionFromSpec(
  s: StyleSpec,
  variant: number,
  index: number,
  roomKeys: readonly RoomLogicKey[],
  base: GenerationSpec,
): ConceptDesign {
  const palette = rotate(s.palette, variant).slice(0, 6);
  const materials = rotate(s.materials, variant).slice(0, 6);
  const fl = s.furniture_language;
  const furniture = [fl[variant % fl.length]!, fl[(variant + 1) % fl.length]!];
  const lighting = rotate(s.lighting_approach, variant).slice(0, 2);
  const label = variant === 0 ? s.display_name : `${s.display_name} ${VARIANT[variant % 4]}`;
  const why: ExplanationLine[] = [
    {
      text: `${words(materials[0]!)[0]!.toUpperCase()}${words(materials[0]!).slice(1)} and ${words(materials[1]!)} carry the ${s.display_name} look.`,
      cites: ['direction.materials'],
    },
    { text: s.indian_context[0]!, cites: ['style.indian_context[0]'] },
  ];
  const roomKey = roomKeys.find((k) => ROOM_WHY[k]);
  if (roomKey) why.push({ text: ROOM_WHY[roomKey]!, cites: [`room.${roomKey.split('.')[1]}`] });
  const likedHere = (base.preferences?.liked_materials ?? []).find((m) => materials.includes(m));
  if (likedHere)
    why.push({
      text: `It uses ${words(likedHere)}, which you kept before.`,
      cites: ['preferences.liked_materials', 'direction.materials'],
    });
  return {
    index,
    label: label.slice(0, 32),
    style_slug: s.slug,
    palette,
    materials,
    furniture_language: furniture,
    lighting,
    why: why.slice(0, 4),
  };
}

export interface ControlsOptions {
  reading?: RoomReadingV3 | null;
  /** The reading's current-style guess (`RoomAnalysis.current_style`), when there is one. */
  currentStyles?: readonly string[];
  /**
   * AIA-3 (compiler 7 only): Auto uses `resolveAutoStylesV2` (room-type picks, one different
   * library style per concept). `avoid` holds the styles already shown on the project for "More
   * like this"; `key` is the project id. Absent: the ARD 07 resolution, unchanged. AIA-6: `table:
   * 'v3'` (compiler 9) uses the warmer room-type picks and the reading's room kind.
   */
  autoStyles?: { avoid?: readonly string[]; key?: string | null; table?: 'v2' | 'v3' } | null;
}

/** Extra names a person may use for a library style (whole words; never a bare "minimal"). */
const STYLE_ALIASES: Partial<Record<string, string[]>> = {
  scandinavian: ['scandi', 'nordic'],
  'mid-century-modern': ['mid century', 'midcentury', 'mid-century'],
  minimal: ['minimalist', 'minimalistic'],
  'art-deco': ['deco'],
};
/** Slugs whose own words are too common to count as naming the style. */
const WEAK_SLUGS = new Set(['minimal']);

/**
 * LIVE-02: the library styles the person's own words name, in the order they appear (for example
 * "Bright Scandinavian living room" names Scandinavian). With Auto, these become the candidates, so
 * concept names and looks follow the style the person asked for.
 */
export function namedStyles(words: string | null | undefined): StyleSpec[] {
  const text = ` ${(words ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const found: { s: StyleSpec; at: number }[] = [];
  for (const s of STYLE_SPECS) {
    const names = [
      s.display_name.toLowerCase(),
      ...(WEAK_SLUGS.has(s.slug) ? [] : [s.slug.replace(/-/g, ' ')]),
      ...(STYLE_ALIASES[s.slug] ?? []),
    ].map((n) => ` ${n.replace(/[^a-z0-9]+/g, ' ').trim()} `);
    const at = Math.min(
      ...names.map((n) => text.indexOf(n)).filter((i) => i >= 0),
      Number.POSITIVE_INFINITY,
    );
    if (Number.isFinite(at)) found.push({ s, at });
  }
  return found.sort((a, b) => a.at - b.at).map((x) => x.s);
}

/** The candidate styles for a spec: the chosen style, else styles the words name, else Auto's picks. */
export function candidateStyles(
  base: GenerationSpec,
  count: number,
  o: ControlsOptions = {},
): StyleSpec[] {
  const chosen = styleSpec(base.style_slug ?? null);
  if (chosen) return [chosen];
  if (base.style_id) return [];
  const named = namedStyles(base.prompt_text).slice(0, Math.max(1, count));
  if (named.length) return named;
  if (o.autoStyles)
    return resolveAutoStylesV2(o.reading ?? null, base.preferences, base.room_type, count, {
      currentStyles: o.currentStyles,
      avoid: o.autoStyles.avoid,
      key: o.autoStyles.key,
      ...(o.autoStyles.table ? { table: o.autoStyles.table } : {}),
    })
      .map((x) => styleSpec(x))
      .filter((x): x is StyleSpec => !!x);
  return resolveAutoStyles(
    o.reading ?? null,
    base.preferences,
    base.room_type,
    count,
    o.currentStyles,
  )
    .map((x) => styleSpec(x))
    .filter((x): x is StyleSpec => !!x);
}

/**
 * ARD 07 (task 9 and the 06 fallback): a deterministic spec from the controls and the style
 * library. A chosen style gives variants of its spec; Auto gives one concept per resolved style; a
 * style row without a spec keeps the ARD 06 code directions. Every why line is grounded.
 */
export function specFromControlsV3(
  base: GenerationSpec,
  styleName: string | null,
  o: ControlsOptions = {},
): ConceptDesign[] {
  const roomKeys = specRoomLogic(base, o.reading ?? null);
  const candidates = candidateStyles(base, base.concepts, o);
  let out: ConceptDesign[];
  if (candidates.length === 0) out = legacyControlDirections(base, styleName);
  else if (candidates.length === 1)
    out = Array.from({ length: base.concepts }, (_, i) =>
      directionFromSpec(candidates[0]!, i, i + 1, roomKeys, base),
    );
  else out = candidates.map((s, i) => directionFromSpec(s, 0, i + 1, roomKeys, base));
  return out.map((d) => ({
    ...d,
    why: groundExplanation(
      d,
      styleSpec(d.style_slug),
      base.preferences,
      roomKeys,
      d.why,
      base.room_type,
    ).lines,
  }));
}

/** The brief request's style block: the full candidate specs (Auto) or the chosen spec. */
export function briefStyleText(candidates: readonly StyleSpec[], auto: boolean): string {
  if (candidates.length === 0) return '';
  const head = auto
    ? 'Candidate styles (use one per concept, in this order, and set style_slug to its slug):'
    : 'Chosen style (every concept follows it; set style_slug to its slug):';
  return [
    head,
    ...candidates.map(
      (s) =>
        `- ${s.slug}: ${s.display_name}. ${s.summary} Palette ${s.palette.join(' ')}. Materials ${s.materials.join(', ')}. Furniture: ${s.furniture_language.join('; ')}. Light: ${s.lighting_approach.join('; ')}. Textures ${s.textures.join(', ')}. Avoid: ${s.avoid.join('; ')}. India: ${s.indian_context.join(' ')}`,
    ),
  ].join('\n');
}

/**
 * AIA-3 (W6, compiler 7 only): under Auto, every concept gets its own library style. A brief answer
 * that gave two concepts the same style (or none) has the later one replaced by the next unused
 * candidate's code direction (`directionFromSpec`), so its name, palette and materials match its
 * style. A chosen style (every concept follows it) is returned unchanged. The caller grounds the
 * why lines again.
 */
export function distinctConceptStyles(
  concepts: readonly ConceptDesign[],
  base: GenerationSpec,
  candidates: readonly StyleSpec[],
  roomKeys: readonly RoomLogicKey[],
): ConceptDesign[] {
  if (base.style_slug || base.style_id || candidates.length < 2) return [...concepts];
  const used = new Set<string>();
  return concepts.map((c) => {
    if (c.style_slug && !used.has(c.style_slug)) {
      used.add(c.style_slug);
      return c;
    }
    const next =
      candidates.find(
        (s) => !used.has(s.slug) && !concepts.some((x) => x !== c && x.style_slug === s.slug),
      ) ?? candidates.find((s) => !used.has(s.slug));
    if (!next) return c;
    used.add(next.slug);
    return directionFromSpec(next, 0, c.index, roomKeys, base);
  });
}
