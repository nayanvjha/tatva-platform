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
