import {
  READING_ROOM_LABELS,
  WORKSPACE_ROOM_TYPE_LABELS,
  readingWord,
  toExplanationLines,
  type ConceptDesignReport,
  type ConceptDirection,
  type DesignReportColour,
  type DesignReportLine,
  type GenerationSpec,
  type RoomReadingV3,
  type StyleSpec,
} from '@tatva/contracts';
import { cleanKeepList } from './keep-list';
import { sacredFromReading } from './sacred';
import { colourWord } from './sections';
import { asksFunctionChange } from './sections-v7';
import { fixedFromReadingV8, furnitureFromReadingV8 } from './sections-v8';

/**
 * AIA-5: the design report of one concept, built only from what the run already stored: the
 * spec's direction (the brief), the style library entry, the room reading and the chat keep list.
 * No AI call, no measurement and no price (no catalogue data is linked to a concept). Every line
 * is either `existing` (kept as it is in the room) or `proposed` (a change this concept suggests).
 */
export interface DesignReportInput {
  outputId: string;
  conceptLabel: string | null;
  spec: GenerationSpec | null;
  /** 0-based concept index (the output's `variant_index`). */
  index: number;
  style: StyleSpec | null;
  reading: RoomReadingV3 | null;
  keepList?: readonly string[] | null;
  /** The compiler that made the picture; the soft-furnishing line is compiler 8's strict rule. */
  compilerVersion?: number | null;
}

const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
const clip = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}.` : s);
const words = (slug: string) => readingWord(slug);
const dropThe = (s: string) => s.replace(/^the /, '');

/** Relative lightness 0 to 1 of a hex. */
function lightness(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
}

/**
 * The palette with where each colour goes: a why line that cites `direction.palette[i]` names the
 * use; otherwise a suggestion by lightness (lightest: walls and large surfaces; darkest: accents;
 * the rest: furniture and textiles), marked `suggested`. No 60/30/10 share: the style library
 * states none, so `share` is null.
 */
export function reportPalette(direction: ConceptDirection | undefined): DesignReportColour[] {
  const palette = (direction?.palette ?? []).slice(0, 6);
  if (palette.length === 0) return [];
  const why = toExplanationLines(direction?.why);
  const order = palette.map((h, i) => ({ h, i, l: lightness(h) })).sort((a, b) => b.l - a.l);
  const lightest = order[0]!.i;
  const darkest = order[order.length - 1]!.i;
  return palette.map((hex, i) => {
    const cited = why.find((w) => w.cites.includes(`direction.palette[${i}]`));
    const use = cited
      ? cited.text
      : i === lightest
        ? 'Walls and large surfaces'
        : i === darkest && palette.length > 2
          ? 'Accents: cushions, art and small decor'
          : 'Furniture, textiles and rugs';
    return { hex, name: colourWord(hex), share: null, use: clip(use), suggested: !cited };
  });
}

const AMBIENT_RE =
  /\b(ambient|ceiling|cove|overall|general|daylight|natural light|pendant|chandelier|flush|diffused|wash)\b/i;
const TASK_RE =
  /\b(task|desk|reading|bedside|study|work|mirror|vanity|under-cabinet|counter|focused)\b/i;
const ACCENT_RE =
  /\b(accent|highlight|picture|art|spot|spotlight|uplight|candle|string|niche|feature|brass lamp|floor lamp|table lamp|lantern)\b/i;

/**
 * The lighting layers, from the direction's lighting lines and the style's lighting approach, each
 * line put in one layer by its words (task and accent words first, then ambient). A line that names
 * none of them is ambient when nothing else is, else accent. Empty layers stay empty (no invented
 * light).
 */
export function reportLighting(
  direction: ConceptDirection | undefined,
  style: StyleSpec | null,
): ConceptDesignReport['lighting'] {
  const out: ConceptDesignReport['lighting'] = { ambient: [], task: [], accent: [] };
  const lines = [...(direction?.lighting ?? []), ...(style?.lighting_approach ?? [])];
  const seen = new Set<string>();
  for (const raw of lines) {
    const text = cap(raw.trim());
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    const layer = TASK_RE.test(text)
      ? 'task'
      : ACCENT_RE.test(text)
        ? 'accent'
        : AMBIENT_RE.test(text) || out.ambient.length === 0
          ? 'ambient'
          : 'accent';
    if (out[layer].length < 3) out[layer].push(clip(text));
  }
  return out;
}

const MODE_KEPT: Record<GenerationSpec['preservation'], string> = {
  strict:
    'Walls, windows, doors, the ceiling, every main piece of furniture and where it stands are kept.',
  flexible:
    'Walls, windows, doors and the ceiling are kept; the furniture keeps its kind but may move.',
  conceptual:
    'This is a broad idea for the same room: doors, windows and other fixed elements keep their places, their finishes may change.',
};

/** What stays as it is: the mode, the room's use and furniture, fixed elements, sacred objects, the keep list. */
export function reportKept(
  spec: GenerationSpec | null,
  reading: RoomReadingV3 | null,
  keepList: readonly string[] | null | undefined,
): DesignReportLine[] {
  const out: DesignReportLine[] = [];
  const add = (text: string) => {
    if (out.length < 16) out.push({ text: clip(text), status: 'existing' });
  };
  if (!spec) return out;
  add(MODE_KEPT[spec.preservation]);
  if (!asksFunctionChange(spec.prompt_text)) {
    const room =
      spec.room_type !== 'auto'
        ? WORKSPACE_ROOM_TYPE_LABELS[spec.room_type].toLowerCase()
        : reading?.room_type_guess &&
            reading.room_type_guess !== 'other' &&
            reading.field_confidence.room_type.level !== 'low'
          ? READING_ROOM_LABELS[reading.room_type_guess]
          : null;
    if (room) add(`The room stays a ${room}.`);
    for (const f of furnitureFromReadingV8(reading))
      add(
        spec.preservation === 'strict'
          ? `${cap(dropThe(f))}, in the same place`
          : `${cap(dropThe(f))}, as the same kind of piece`,
      );
  }
  const fixed = fixedFromReadingV8(reading);
  if (fixed.length) for (const f of fixed) add(`${cap(dropThe(f))}, as it is`);
  else
    add(
      'Doors, windows with their grilles and frames, vents, AC units, fans and switchboards, as they are',
    );
  for (const s of sacredFromReading(reading)) add(`${cap(dropThe(s))}, untouched`);
  for (const k of cleanKeepList(keepList)) add(`${cap(k)}, as you asked`);
  return out;
}

/** What the concept proposes to change (every line `proposed`). */
export function reportChanges(
  spec: GenerationSpec | null,
  direction: ConceptDirection | undefined,
  palette: DesignReportColour[],
  compilerVersion: number | null | undefined,
): DesignReportLine[] {
  const out: DesignReportLine[] = [];
  const add = (text: string) => {
    if (out.length < 12) out.push({ text: clip(text), status: 'proposed' });
  };
  const walls = palette.find((p) => p.use === 'Walls and large surfaces');
  if (walls) add(`Walls refinished in ${walls.name} (${walls.hex})`);
  if (spec?.materials.walls) add(`Walls in ${words(spec.materials.walls)}, your choice`);
  if (spec?.materials.floor) add(`Floor in ${words(spec.materials.floor)}, your choice`);
  for (const line of direction?.furniture_language ?? []) add(cap(line));
  if (spec?.preservation === 'strict' && (compilerVersion ?? 0) >= 8) {
    add('Bed made with styled bedding; cushions, a throw and a rug added or restyled');
    add('Curtains or blinds on the existing windows, lamps, plants and art on clear walls');
    add('Floor and surfaces cleared of loose clothes, bags, cables and clutter');
  }
  return out;
}

/** The report of one concept (see the module note). */
export function buildDesignReport(input: DesignReportInput): ConceptDesignReport {
  const { spec, style, reading } = input;
  const directions = spec?.directions ?? [];
  const direction =
    directions.find((d) => d.index === input.index + 1) ?? directions[input.index] ?? undefined;
  const styleName = style?.display_name ?? null;
  const label = direction?.label ?? input.conceptLabel ?? null;
  const room =
    spec && spec.room_type !== 'auto'
      ? WORKSPACE_ROOM_TYPE_LABELS[spec.room_type].toLowerCase()
      : reading?.room_type_guess && reading.room_type_guess !== 'other'
        ? READING_ROOM_LABELS[reading.room_type_guess]
        : 'room';
  const lead = styleName ? `A ${styleName} design for your ${room}` : `A design for your ${room}`;
  const second = direction?.emphasis?.trim() || style?.summary || '';
  const summary = clip(
    `${label ? `${label}: ` : ''}${lead}.${second ? ` ${cap(second.replace(/\.?$/, '.'))}` : ''}`,
    400,
  );
  const palette = reportPalette(direction);
  const materials: DesignReportLine[] = [];
  for (const m of direction?.materials ?? style?.materials ?? []) {
    if (materials.length >= 8) break;
    materials.push({ text: cap(words(m)), status: 'proposed' });
  }
  const finishes: DesignReportLine[] = [];
  const floor = reading?.floor.material;
  if (floor && !spec?.materials.floor)
    finishes.push({
      text: `Floor: your existing ${words(floor)}${spec?.preservation === 'conceptual' ? '' : ', refinished'}`,
      status: 'existing',
    });
  const notes: string[] = [];
  for (const n of style?.indian_context ?? []) if (notes.length < 3) notes.push(clip(cap(n)));
  if (style?.avoid.length) notes.push(clip(`Avoid ${style.avoid.slice(0, 3).join('; ')}.`));
  notes.push(
    'This picture is an idea made with AI. Check sizes, colours and materials in the room before you buy anything.',
  );
  return {
    output_id: input.outputId,
    concept_label: input.conceptLabel,
    style_slug: direction?.style_slug ?? spec?.style_slug ?? style?.slug ?? null,
    style_name: styleName,
    preservation: spec?.preservation ?? null,
    summary,
    palette,
    materials: [...materials, ...finishes].slice(0, 10),
    lighting: reportLighting(direction, style),
    kept: reportKept(spec, reading, input.keepList),
    changes: reportChanges(spec, direction, palette, input.compilerVersion),
    notes: notes.slice(0, 6),
  };
}
