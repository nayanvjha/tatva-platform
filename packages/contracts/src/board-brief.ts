import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Scenario 2 W2.02: a Creative Canvas board turned into a design brief. Tatva AI proposes; code
 * decides: every field must cite board items that are on the board and visible, sizes and counts are
 * removed, colours are computed by code from the cited pictures, and style names are matched to
 * Tatva's style list by code. The person keeps, edits or removes each field, then approves; "Use
 * this brief" adds the kept fields to the requirement list as Open rows (Tatva AI never marks met).
 *
 * The run uses the `design_brief` capability with prompt version `board-1` (D-S2-2201): a new
 * capability name would break installed phones that parse the run history strictly.
 */
export const BOARD_BRIEF_PROMPT_VERSION = 'board-1';
/** Pictures sent as pictures per request (the provider request carries at most 4); the rest go as words. */
export const BOARD_BRIEF_MAX_IMAGES = 4;

export const BoardBriefKind = z.enum(['style', 'palette', 'material', 'furniture', 'room']);
export type BoardBriefKind = z.infer<typeof BoardBriefKind>;

export const BOARD_BRIEF_KIND_LABELS: Readonly<Record<BoardBriefKind, string>> = {
  style: 'Style',
  palette: 'Colours',
  material: 'Material',
  furniture: 'Furniture',
  room: 'Room wish',
};

const sourceIds = z.array(z.uuid()).min(1).max(20);

/** What the model returns (checked, then sanitised; never stored as it came). */
export const BoardBriefModelOutput = z
  .object({
    items: z
      .array(
        z
          .object({
            kind: BoardBriefKind,
            text: z.string().trim().min(1).max(200),
            source_ids: sourceIds,
          })
          .strict(),
      )
      .max(30),
  })
  .strict();
export type BoardBriefModelOutput = z.infer<typeof BoardBriefModelOutput>;

export const BoardBriefField = z
  .object({
    id: z.string().min(1).max(40),
    kind: BoardBriefKind,
    text: z.string().max(200),
    /** For palette: the colour computed by code from the cited picture (never from the model). */
    hex: z
      .string()
      .regex(/^#[0-9a-f]{6}$/)
      .nullable(),
    /** For style: the Tatva style it matched (by code); null when none matched. */
    style_id: z.uuid().nullable(),
    source_ids: sourceIds,
    kept: z.boolean(),
  })
  .strict();
export type BoardBriefField = z.infer<typeof BoardBriefField>;

export const BoardBriefState = z.enum(['draft', 'edited', 'approved']);
export type BoardBriefState = z.infer<typeof BoardBriefState>;

export const BoardBrief = z
  .object({
    run_id: z.uuid(),
    document_id: z.uuid(),
    state: BoardBriefState,
    fields: z.array(BoardBriefField).max(30),
    /** Pictures sent as words only, because their rights do not allow Tatva AI use (AC-07). */
    words_only_ids: z.array(z.uuid()).max(200),
    /** True once "Use this brief" has added the kept fields to the requirement list. */
    used: z.boolean(),
    /** The stored version number (1 for the draft); an edit or approve names the version it saw. */
    version: z.number().int().min(1),
  })
  .strict();
export type BoardBrief = z.infer<typeof BoardBrief>;

export const BoardBriefStarted = z
  .object({ run_id: z.uuid(), status: z.literal('done'), brief: BoardBrief })
  .strict();
export type BoardBriefStarted = z.infer<typeof BoardBriefStarted>;

/** The briefs of one canvas, newest first (a viewer sees approved ones only). */
export const BoardBriefList = z.object({ items: z.array(BoardBrief).max(20) }).strict();
export type BoardBriefList = z.infer<typeof BoardBriefList>;

export const InterpretBoard = z.object({ include_notes: z.boolean().optional() }).strict();
export type InterpretBoard = z.infer<typeof InterpretBoard>;

export const BoardBriefPatch = z
  .object({
    fields: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            text: z.string().trim().min(1).max(200).optional(),
            kept: z.boolean().optional(),
          })
          .strict(),
      )
      .max(30)
      .optional(),
    approve: z.literal(true).optional(),
    use: z.literal(true).optional(),
    /** The version the person saw; a stale one answers 409 INVALID_STATE. */
    version: z.number().int().min(1),
  })
  .strict();
export type BoardBriefPatch = z.infer<typeof BoardBriefPatch>;

/** A size, a dimension or a count with a unit ("2100 mm", "7 ft", "3 x 4 m", "two metres"). */
const SIZE_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:x|×|by)\s*\d+(?:[.,]\d+)?(?:\s*(?:mm|cm|m|metres?|meters?|ft|feet|foot|in|inch(?:es)?)(?![a-z]))?|\b\d+(?:[.,]\d+)?\s*(?:mm|cm|m|metres?|meters?|ft|feet|foot|in|inch(?:es)?|"|')(?![a-z])|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:metres?|meters?|feet|foot|inch(?:es)?)\b/gi;

/** The words with every size, dimension and count with a unit cut out (AC-03). */
export function cutSizes(text: string): string {
  return text
    .replace(SIZE_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .trim();
}

/**
 * The fields Tatva can show from a model answer: each item must cite at least one visible board
 * element (unknown or hidden ids are dropped, and an item left with none is removed, AC-02), and every
 * size or dimension is cut from the words (AC-03). Pure; colours and style ids are added later by code.
 */
export function sanitiseBoardBrief(
  output: BoardBriefModelOutput,
  visibleIds: ReadonlySet<string>,
): { fields: Omit<BoardBriefField, 'hex' | 'style_id'>[]; dropped: number } {
  const fields: Omit<BoardBriefField, 'hex' | 'style_id'>[] = [];
  let dropped = 0;
  output.items.forEach((item, i) => {
    const ids = [...new Set(item.source_ids.filter((id) => visibleIds.has(id)))];
    const text = cutSizes(item.text);
    if (ids.length === 0 || text.length === 0) {
      dropped += 1;
      return;
    }
    fields.push({ id: `f${i + 1}`, kind: item.kind, text, source_ids: ids, kept: true });
  });
  return { fields, dropped };
}

/**
 * Scenario 2 W2.03: Show me this room. An approved board brief becomes a Tatva AI room picture
 * (Level 1: visual idea only) on the `image_generate` path. The brief is the only text input; board
 * pictures whose rights allow Tatva AI use may go as pictures (three at most), the rest as words.
 */
export const BOARD_ROOM_IMAGE_MAX_REFS = 3;
/** The words on a room picture and its frame (web and phone), and the copy check warning. */
export const GENERATED_PICTURE_LABEL = 'Tatva AI concept';
export const COPIED_REFERENCE_WARNING = 'Too close to one of your reference pictures';
export const BOARD_ROOM_IMAGE_MAX_COUNT = 4;

/** The kinds in the order the instruction states them. */
const INSTRUCTION_ORDER: readonly BoardBriefKind[] = [
  'room',
  'style',
  'palette',
  'material',
  'furniture',
];
const INSTRUCTION_HEADS: Readonly<Record<BoardBriefKind, string>> = {
  room: 'Room',
  style: 'Style',
  palette: 'Colours',
  material: 'Materials',
  furniture: 'Furniture',
};

/**
 * The picture instruction from an approved brief: kept fields only, grouped by kind in a fixed order,
 * every size cut out, the same words in the same order every time (stable for the dedupe hash). A
 * palette line names its measured colour. Never a measurement, never a plan.
 */
export function boardRoomInstruction(
  fields: readonly Pick<BoardBriefField, 'kind' | 'text' | 'hex' | 'kept'>[],
): string {
  const parts: string[] = [];
  for (const kind of INSTRUCTION_ORDER) {
    const words = fields
      .filter((f) => f.kept && f.kind === kind)
      .map((f) => {
        const t = cutSizes(f.text.replace(/[«»]/g, '')).slice(0, 200);
        return kind === 'palette' && f.hex ? `${t} (${f.hex.toLowerCase()})` : t;
      })
      .filter((t) => t.length > 0);
    if (words.length) parts.push(`${INSTRUCTION_HEADS[kind]}: ${words.join('; ')}.`);
  }
  if (parts.length === 0) return '';
  return [
    'A photorealistic interior picture of one room, as a visual idea only.',
    ...parts,
    'Show no text, no labels, no measurements and no people.',
  ]
    .join(' ')
    .slice(0, 3500);
}

export const BoardRoomImageStart = z
  .object({
    brief_run_id: z.uuid(),
    exclude_element_ids: z.array(z.uuid()).max(50).optional(),
    count: z.number().int().min(1).max(BOARD_ROOM_IMAGE_MAX_COUNT).optional(),
  })
  .strict();
export type BoardRoomImageStart = z.infer<typeof BoardRoomImageStart>;

/** `photo` waits on D-RW-01 (member room photos abroad); until then every run is `text`. */
export const BoardRoomImageMode = z.enum(['text', 'photo']);
export type BoardRoomImageMode = z.infer<typeof BoardRoomImageMode>;

export const BoardRoomImageStarted = z
  .object({ run_id: z.uuid(), mode: BoardRoomImageMode, replayed: z.boolean() })
  .strict();
export type BoardRoomImageStarted = z.infer<typeof BoardRoomImageStarted>;

/** One room picture run for a canvas, for the editor, the inputs sheet and next-load placement. */
export const BoardRoomImage = z
  .object({
    run_id: z.uuid(),
    status: z.enum([
      'queued',
      'running',
      'partial',
      'done',
      'failed',
      'cancelled',
      'blocked_policy',
    ]),
    error_code: z.string().max(64).nullable(),
    mode: BoardRoomImageMode,
    brief_run_id: z.uuid(),
    brief_version: z.number().int().min(1),
    element_ids: z.array(z.uuid()).max(50),
    picture_ids: z.array(z.uuid()).max(BOARD_ROOM_IMAGE_MAX_REFS),
    words_only_ids: z.array(z.uuid()).max(50),
    notes: z.array(z.string().max(120)).max(30),
    outputs: z
      .array(
        z
          .object({
            output_id: z.uuid(),
            file_id: z.uuid().nullable(),
            placed: z.boolean(),
            copied_reference: z.boolean(),
          })
          .strict(),
      )
      .max(BOARD_ROOM_IMAGE_MAX_COUNT),
    mine: z.boolean(),
    created_at: z.iso.datetime(),
  })
  .strict();
export type BoardRoomImage = z.infer<typeof BoardRoomImage>;
export const BoardRoomImageList = z.object({ items: z.array(BoardRoomImage).max(20) }).strict();
export type BoardRoomImageList = z.infer<typeof BoardRoomImageList>;

/**
 * Scenario 2 W2.04: Plan this. An approved board brief starts a plan in the same home project. No
 * size is invented: the project's plot or the person's typed values are used, and anything missing
 * comes back as a question. One room is drawn from two typed inside lengths.
 */
const planMm = z.number().int().min(1_000).max(60_000);
export const BoardPlanStartBody = z
  .object({
    brief_run_id: z.uuid(),
    mode: z.enum(['whole_home', 'one_room']),
    measurements: z
      .object({
        plot_width_mm: z.number().int().min(3_000).max(60_000).optional(),
        plot_depth_mm: z.number().int().min(3_000).max(60_000).optional(),
        room: z.object({ type: RoomType, length_mm: planMm, width_mm: planMm }).strict().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type BoardPlanStartBody = z.infer<typeof BoardPlanStartBody>;

export const BoardPlanMissingField = z.enum([
  'plot_width_mm',
  'plot_depth_mm',
  'room_type',
  'room_length_mm',
  'room_width_mm',
  'requirements',
]);
export const BoardPlanStartResult = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('needs_measurements'),
      missing: z
        .array(z.object({ field: BoardPlanMissingField, reason: z.string().max(300) }).strict())
        .max(6),
    })
    .strict(),
  z
    .object({
      status: z.literal('ready'),
      plan_id: z.uuid(),
      mode: z.enum(['whole_home', 'one_room']),
      /** Generic pieces placed for furniture the board names (one room). */
      placed: z.array(z.string().max(60)).max(20),
      left_out: z
        .array(z.object({ words: z.string().max(200), reason: z.string().max(300) }).strict())
        .max(20),
      /** Brief fields filled from Tatva defaults, not from the person or the project (whole home). */
      assumed: z.array(z.string().max(60)).max(30),
    })
    .strict(),
]);
export type BoardPlanStartResult = z.infer<typeof BoardPlanStartResult>;
