import {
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
import { paletteJobs, wallsLocked } from './knowledge';
import { locksKeepWalls } from './locks';
import { sacredFromReading } from './sacred';
import { colourWord } from './sections';
import { asksFunctionChange } from './sections-v7';
import { fixedFromReadingV8, furnitureFromReadingV8 } from './sections-v8';
import { personalFromReading } from './personal';
import { readingHasDesk, readingRoomKind, roomKindWords, type RoomKind } from './room-kind';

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
  /** T2 (compiler 12): the elements kept from the chosen design; a walls lock keeps the walls. */
  locks?: readonly string[] | null;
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
 * states none, so `share` is null. T2-5: compiler 11 runs pass `knowledge` and get the jobs and
 * shares of the design knowledge instead (`reportPaletteV11`).
 */
export function reportPalette(
  direction: ConceptDirection | undefined,
  knowledge?: { lockedWalls: boolean } | null,
): DesignReportColour[] {
  const palette = (direction?.palette ?? []).slice(0, 6);
  if (palette.length === 0) return [];
  const why = toExplanationLines(direction?.why);
  if (knowledge) return reportPaletteV11(palette, why, knowledge.lockedWalls);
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

/** T2-5: each job's report words, the same jobs compiler v11 gave the image model. */
const JOB_USE: Record<'main' | 'secondary' | 'accent' | 'anchor' | 'support', string> = {
  main: 'Walls and large surfaces',
  secondary: 'Curtains, upholstery and rugs',
  accent: 'Small accents: cushions, art and decor',
  anchor: 'Frames and legs',
  support: 'Small touches',
};
const JOB_SHARE = { main: 60, secondary: 30, accent: 10, anchor: null, support: null } as const;

/**
 * T2-5 (compiler 11 and later): the palette by the core `paletteRoles` jobs, with the 60/30/10
 * share of the main, secondary and accent colour (a common designer's rule of thumb, shown as
 * "about" on screen). A why line that cites the colour still names its use; the share stays the
 * job's. When the member keeps the walls, the main colour goes on the largest surfaces except them.
 */
function reportPaletteV11(
  palette: readonly string[],
  why: ReturnType<typeof toExplanationLines>,
  lockedWalls: boolean,
): DesignReportColour[] {
  const jobs = paletteJobs(palette);
  return jobs.map((j, i) => {
    const cited = why.find((w) => w.cites.includes(`direction.palette[${i}]`));
    const use = cited
      ? cited.text
      : j.role === 'main' && lockedWalls
        ? 'Largest surfaces except the walls'
        : JOB_USE[j.role];
    return {
      hex: j.hex,
      name: colourWord(j.hex),
      share: JOB_SHARE[j.role],
      use: clip(use),
      suggested: !cited,
    };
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

/**
 * AIA-6: the room the report names: the member's setting, else the reading's room kind (its guess,
 * confirmed or found by its furniture) when that is not a low-confidence guess. Null when unknown.
 */
export function reportRoomWords(
  spec: GenerationSpec | null,
  reading: RoomReadingV3 | null,
): string | null {
  if (spec && spec.room_type !== 'auto')
    return WORKSPACE_ROOM_TYPE_LABELS[spec.room_type].toLowerCase();
  const k = readingRoomKind(reading);
  return k && k.confidence !== 'low' ? roomKindWords(k.kind) : null;
}

type TaskRoom = 'bedroom' | 'study' | 'office' | 'kitchen' | 'living' | 'bathroom' | 'dining';
const TASK_ROOM_OF_SETTING: Partial<Record<GenerationSpec['room_type'], TaskRoom>> = {
  bedroom_master: 'bedroom',
  bedroom_guest: 'bedroom',
  bedroom_kids: 'bedroom',
  study_home_office: 'study',
  kitchen_modular: 'kitchen',
  living: 'living',
  bathroom: 'bathroom',
  dining: 'dining',
};
const TASK_ROOM_OF_KIND: Partial<Record<RoomKind, TaskRoom>> = {
  bedroom: 'bedroom',
  master_bedroom: 'bedroom',
  kids_bedroom: 'bedroom',
  study: 'study',
  office: 'office',
  kitchen: 'kitchen',
  living: 'living',
  bathroom: 'bathroom',
  dining: 'dining',
};
const TASK_LIGHT: Record<TaskRoom, string> = {
  bedroom: 'Suggested: a reading lamp or wall light beside the bed',
  study: 'Suggested: a desk lamp on the desk, to the side away from your writing hand',
  office:
    'Suggested: even overhead light over the desks, softer near the screen so the projection stays clear',
  kitchen: 'Suggested: under-cabinet lights over the counter',
  living: 'Suggested: a floor or table lamp beside the seating for reading',
  bathroom: 'Suggested: even light on both sides of the mirror',
  dining: 'Suggested: a warm pendant light over the table',
};
const DESK_LIGHT = 'Suggested: a desk lamp on the desk';

/**
 * AIA-6: task lighting suggested from the room when the direction and the style name none: a
 * reading lamp beside a bed, a desk lamp on a desk, even overhead light in a seminar room. Each
 * line starts "Suggested:" so it is never read as part of the picture. Empty when the room is
 * unknown.
 */
export function suggestedTaskLighting(
  spec: GenerationSpec | null,
  reading: RoomReadingV3 | null,
): string[] {
  const kind = readingRoomKind(reading);
  const room =
    spec && spec.room_type !== 'auto'
      ? TASK_ROOM_OF_SETTING[spec.room_type]
      : kind && kind.confidence !== 'low'
        ? TASK_ROOM_OF_KIND[kind.kind]
        : undefined;
  const out: string[] = [];
  if (room) out.push(TASK_LIGHT[room]);
  if (room !== 'study' && room !== 'office' && readingHasDesk(reading)) out.push(DESK_LIGHT);
  return out.slice(0, 3);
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
    const room = reportRoomWords(spec, reading);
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
  for (const p of personalFromReading(reading)) add(`${cap(dropThe(p))}, untouched`);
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

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * AIA-6: the summary without the style name said twice. When the concept label is just the style
 * name ("Scandinavian"), it is not repeated before "A Scandinavian design ..."; when the label
 * already holds the style name ("Warm Japandi retreat"), the label leads ("Warm Japandi retreat
 * for your bedroom."); otherwise "Label: A Style design for your room.". Then the direction's
 * emphasis, else the style's summary, unless it only repeats the style name.
 */
export function reportSummary(
  label: string | null,
  styleName: string | null,
  room: string,
  seconds: readonly string[],
): string {
  const l = label?.trim() ?? '';
  const sameAsStyle = !!styleName && norm(l) === norm(styleName);
  const holdsStyle = !!styleName && !sameAsStyle && ` ${norm(l)} `.includes(` ${norm(styleName)} `);
  const article = (w: string) => (/^[aeiou]/i.test(w) ? 'An' : 'A');
  const lead = holdsStyle
    ? `${cap(l)} for your ${room}`
    : styleName
      ? `${l && !sameAsStyle ? `${l}: ` : ''}${article(styleName)} ${styleName} design for your ${room}`
      : `${l ? `${l}: ` : ''}A design for your ${room}`;
  const second =
    seconds
      .map((x) => x.trim())
      .find((x) => x && (!styleName || norm(x) !== norm(styleName)) && norm(x) !== norm(l)) ?? '';
  return clip(`${lead}.${second ? ` ${cap(second.replace(/\.?$/, '.'))}` : ''}`, 400);
}

/** The lighting layers with suggested task light added when the task layer is empty (AIA-6). */
function withSuggestedTask(
  lighting: ConceptDesignReport['lighting'],
  spec: GenerationSpec | null,
  reading: RoomReadingV3 | null,
): ConceptDesignReport['lighting'] {
  if (lighting.task.length) return lighting;
  return { ...lighting, task: suggestedTaskLighting(spec, reading).map((x) => clip(x)) };
}

/** The report of one concept (see the module note). */
export function buildDesignReport(input: DesignReportInput): ConceptDesignReport {
  const { spec, style, reading } = input;
  const directions = spec?.directions ?? [];
  const direction =
    directions.find((d) => d.index === input.index + 1) ?? directions[input.index] ?? undefined;
  const styleName = style?.display_name ?? null;
  const label = direction?.label ?? input.conceptLabel ?? null;
  const summary = reportSummary(label, styleName, reportRoomWords(spec, reading) ?? 'room', [
    direction?.emphasis?.trim() ?? '',
    style?.summary ?? '',
  ]);
  // T2-5: compiler 11 runs report the palette by the jobs the image model was given.
  const palette = reportPalette(
    direction,
    (input.compilerVersion ?? 0) >= 11 && spec
      ? {
          lockedWalls:
            wallsLocked(spec, input.keepList) ||
            ((input.compilerVersion ?? 0) >= 12 && locksKeepWalls(input.locks ?? [])),
        }
      : null,
  );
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
    'This picture is an idea made with Tatva AI. Check sizes, colours and materials in the room before you buy anything.',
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
    lighting: withSuggestedTask(reportLighting(direction, style), spec, reading),
    kept: reportKept(spec, reading, input.keepList),
    changes: reportChanges(spec, direction, palette, input.compilerVersion),
    notes: notes.slice(0, 6),
  };
}
