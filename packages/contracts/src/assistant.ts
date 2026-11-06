import { AdaptResultV2, Measurement, SceneId, WallSide } from './design';
import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * TB-9 design assistant (D-TB-68 to D-TB-83; 27/04 sections 4 to 6). A conversation that builds a
 * brief for one design project, checks it against the room with the engine, and asks the engine
 * for layouts. The model only ever answers an `AssistantStep`: reply text, an optional question, a
 * brief patch and an intent. No shape the model fills has a coordinate or a size field (AC-05,
 * D-TB-73): a length the member gives enters only as a `LengthArg` quoting the member's own words,
 * which the engine parses and stores as a measurement typed by the member, never a tape reading.
 * Every shape is strict, so an extra key such as `x_mm` is refused at the edge.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const TagSlug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const Note = z.string().trim().max(200);

// ---------------------------------------------------------------------------------------------
// Brief (D-TB-76)

/** How much each concern matters to the member, 0 (not at all) to 3 (a lot). */
const Weight = z.number().int().min(0).max(3);
export const BriefWeights = z
  .object({
    storage: Weight,
    seating: Weight,
    circulation: Weight,
    light: Weight,
    privacy: Weight,
    work: Weight,
  })
  .strict();
export type BriefWeights = z.infer<typeof BriefWeights>;
export const BRIEF_WEIGHT_KEYS = [
  'storage',
  'seating',
  'circulation',
  'light',
  'privacy',
  'work',
] as const satisfies readonly (keyof BriefWeights)[];

/** Every concern at 1: what a new brief starts with. */
export const DEFAULT_BRIEF_WEIGHTS: BriefWeights = {
  storage: 1,
  seating: 1,
  circulation: 1,
  light: 1,
  privacy: 1,
  work: 1,
};

/** Bed size words. The engine maps a word to a library bed; the model never names a width. */
export const BedSize = z.enum(['single', 'double', 'queen', 'king']);
export type BedSize = z.infer<typeof BedSize>;

export const BriefWants = z
  .object({
    bed_size: BedSize.nullable(),
    wardrobe: z.boolean(),
    desk: z.boolean(),
    /** Seats wanted besides the bed (sofa, bench or chairs), a small count. */
    seating: z.number().int().min(0).max(8),
    storage: z.boolean(),
    tv: z.boolean(),
    puja_unit: z.boolean(),
  })
  .strict();
export type BriefWants = z.infer<typeof BriefWants>;

/** What a told length is about. */
export const ToldLengthAbout = z.enum([
  'room_width',
  'room_depth',
  'ceiling_height',
  'wall_north',
  'wall_east',
  'wall_south',
  'wall_west',
  'other',
]);
export type ToldLengthAbout = z.infer<typeof ToldLengthAbout>;

/**
 * The only way a length enters from the model (27/04 section 5.1): a quote of the member's own
 * words. The engine checks the quote is in the member's text and parses it with `parseLength`.
 * There is no number field the model can fill.
 */
export const LengthArg = z
  .object({ quote: z.string().trim().min(1).max(80), from: z.literal('member') })
  .strict();
export type LengthArg = z.infer<typeof LengthArg>;

/** A length the member told the assistant, as the engine read it: typed by the member, estimated. */
export const ToldLength = z
  .object({
    about: ToldLengthAbout,
    quote: z.string().max(80),
    measurement: Measurement.refine(
      (m) => m.source === 'typed_by_user' && m.state === 'estimated',
      {
        message: 'A told length is typed by the member and estimated',
      },
    ),
  })
  .strict();
export type ToldLength = z.infer<typeof ToldLength>;

export const AssistantBrief = z
  .object({
    room_use: RoomType.nullable(),
    people: z.number().int().min(1).max(12).nullable(),
    /** Scene object ids the member wants kept where they are. */
    must_keep: z.array(SceneId).max(20),
    wants: BriefWants,
    light_note: Note.nullable(),
    privacy_note: Note.nullable(),
    style_ids: z.array(TagSlug).max(6),
    weights: BriefWeights,
    told_lengths: z.array(ToldLength).max(12),
  })
  .strict();
export type AssistantBrief = z.infer<typeof AssistantBrief>;

/** A told length in a patch: what it is about and the member's words. */
export const ToldLengthPatch = z.object({ about: ToldLengthAbout, length: LengthArg }).strict();
export type ToldLengthPatch = z.infer<typeof ToldLengthPatch>;

/** What the model may change in the brief. No coordinate or size field (AC-05). */
export const BriefPatch = z
  .object({
    room_use: RoomType.nullable().optional(),
    people: z.number().int().min(1).max(12).nullable().optional(),
    must_keep: z.array(SceneId).max(20).optional(),
    wants: BriefWants.partial().strict().optional(),
    light_note: Note.nullable().optional(),
    privacy_note: Note.nullable().optional(),
    style_ids: z.array(TagSlug).max(6).optional(),
    weights: BriefWeights.partial().strict().optional(),
    told: z.array(ToldLengthPatch).max(6).optional(),
  })
  .strict();
export type BriefPatch = z.infer<typeof BriefPatch>;

// ---------------------------------------------------------------------------------------------
// The model's answer (D-TB-70, D-TB-78)

export const AssistantIntent = z.enum(['continue', 'ask', 'check', 'propose', 'start_over']);
export type AssistantIntent = z.infer<typeof AssistantIntent>;

export const AssistantAsk = z
  .object({
    question: z.string().trim().min(1).max(200),
    suggestions: z.array(z.string().trim().min(1).max(60)).max(4),
  })
  .strict();
export type AssistantAsk = z.infer<typeof AssistantAsk>;

export const AssistantStep = z
  .object({
    reply: z.string().trim().min(1).max(800),
    ask: AssistantAsk.optional(),
    brief_patch: BriefPatch,
    intent: AssistantIntent,
  })
  .strict();
export type AssistantStep = z.infer<typeof AssistantStep>;

// ---------------------------------------------------------------------------------------------
// Numbers and conflicts (D-TB-72, D-TB-77)

/** A number a tool or the engine produced, with where it came from (for the number guard). */
export const AssistantNumber = z
  .object({
    value: z.number(),
    unit: z.enum(['mm', 'm', 'm2', 'nos', 'pct']),
    source: z.string().max(160),
  })
  .strict();
export type AssistantNumber = z.infer<typeof AssistantNumber>;

export const BriefConflictKind = z.enum([
  'bed_too_wide',
  'wall_run_too_short',
  'must_keep_blocks_door',
  'must_keep_blocks_window',
  'service_missing',
]);
export type BriefConflictKind = z.infer<typeof BriefConflictKind>;

export const BriefConflict = z
  .object({
    id: z.string().regex(/^[a-z0-9_:-]{1,80}$/),
    kind: BriefConflictKind,
    rule_id: z.string().regex(/^[A-Z0-9-]{2,20}$/),
    message: z.string().max(400),
    numbers: z.array(AssistantNumber).max(12),
  })
  .strict();
export type BriefConflict = z.infer<typeof BriefConflict>;

// ---------------------------------------------------------------------------------------------
// Tool calls (D-TB-72). The orchestrator makes these from an `AssistantStep`; there is no approve,
// save, move, add or resize tool.

export const AssistantToolName = z.enum([
  'get_project_state',
  'update_brief',
  'ask_user',
  'check_conflicts',
  'propose_layouts',
  'propose_bench_options',
  'validate_scene',
  'compute_quantities',
]);
export type AssistantToolName = z.infer<typeof AssistantToolName>;

export const AssistantToolCall = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('get_project_state') }).strict(),
  z.object({ tool: z.literal('update_brief'), patch: BriefPatch }).strict(),
  z.object({ tool: z.literal('ask_user'), ask: AssistantAsk }).strict(),
  z.object({ tool: z.literal('check_conflicts') }).strict(),
  z.object({ tool: z.literal('propose_layouts'), anyway: z.boolean().optional() }).strict(),
  z
    .object({
      tool: z.literal('propose_bench_options'),
      wall: WallSide,
      users: z.number().int().min(1).max(6).optional(),
      storage: z.boolean().optional(),
    })
    .strict(),
  z.object({ tool: z.literal('validate_scene') }).strict(),
  z.object({ tool: z.literal('compute_quantities') }).strict(),
]);
export type AssistantToolCall = z.infer<typeof AssistantToolCall>;

// ---------------------------------------------------------------------------------------------
// Session and turns (D-TB-69, D-TB-71)

export const AssistantState = z.enum([
  'intake',
  'briefing',
  'await_user',
  'conflict',
  'ready',
  'proposing',
  'proposed',
]);
export type AssistantState = z.infer<typeof AssistantState>;

/** Why a reply was replaced by the fixed copy (D-TB-74, D-TB-75, D-TB-71). */
export const AssistantBlockReason = z.enum([
  'untraced_number',
  'blocked_phrase',
  'policy',
  'too_many_steps',
]);
export type AssistantBlockReason = z.infer<typeof AssistantBlockReason>;

export const AssistantTurn = z
  .object({
    id: id,
    client_turn_id: id,
    at: isoInstant,
    member_text: z.string().max(1000),
    reply: z.string().max(800),
    ask: AssistantAsk.nullable(),
    intent: AssistantIntent,
    state_after: AssistantState,
    /** The `ai_runs` row for the model call; null when no model was called. */
    run_id: id.nullable(),
    blocked: AssistantBlockReason.nullable(),
    tools: z.array(AssistantToolName).max(8),
    conflicts: z.array(BriefConflict).max(20),
  })
  .strict();
export type AssistantTurn = z.infer<typeof AssistantTurn>;

/** At most 40 turns are kept; the oldest are dropped (D-TB-69). */
export const ASSISTANT_MAX_TURNS = 40;

export const AssistantSession = z
  .object({
    project_id: id,
    state: AssistantState,
    brief: AssistantBrief,
    turns: z.array(AssistantTurn).max(ASSISTANT_MAX_TURNS),
    open_conflicts: z.array(BriefConflict).max(20),
    version: z.number().int().min(0),
    created_at: isoInstant.nullable(),
    updated_at: isoInstant.nullable(),
  })
  .strict();
export type AssistantSession = z.infer<typeof AssistantSession>;

export const AssistantTurnRequest = z
  .object({ text: z.string().trim().min(1).max(1000), client_turn_id: id })
  .strict();
export type AssistantTurnRequest = z.infer<typeof AssistantTurnRequest>;

export const AssistantTurnResult = z
  .object({ session: AssistantSession, turn: AssistantTurn })
  .strict();
export type AssistantTurnResult = z.infer<typeof AssistantTurnResult>;

export const AssistantLayoutsRequest = z.object({ anyway: z.boolean().optional() }).strict();
export type AssistantLayoutsRequest = z.infer<typeof AssistantLayoutsRequest>;

/** The v2 adapt result, ranked with the brief's weights, plus the conflicts open when it was made. */
export const AssistantLayoutsResult = z
  .object({
    ...AdaptResultV2.shape,
    weights: BriefWeights,
    conflicts: z.array(BriefConflict).max(20),
    /** True when the member asked for layouts with conflicts still open. */
    anyway: z.boolean(),
  })
  .strict();
export type AssistantLayoutsResult = z.infer<typeof AssistantLayoutsResult>;
