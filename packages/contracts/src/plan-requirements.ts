import {
  BudgetBand,
  Facing,
  HomeKind,
  PlanDisplayUnits,
  PlanExtra,
  PlanFloorBrief,
  PlanHomeLayout,
  PlanId,
  PlanPriority,
  PlanStairChoice,
  PLAN_MAX_FLOORS,
  VastuRuleId,
} from './plan';
import { PLAN_EDIT_MAX_TOOL_CALLS, PlanBriefField, PlanBriefQuote, PlanToolCall } from './plan-ai';
import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * BF-030 (contracts version set at merge; D-BF-0300 to D-BF-0309, REVIEW): the shapes the
 * beginner conversation runs on. Specs: `TATVA-DOCS/32-AI-DESIGN-STUDIO/BEGINNER-FIRST-
 * TRANSFORMATION/07-AI-INTERACTION-SPECIFICATION.md` sections 2 to 4 and
 * `08-STRUCTURED-COMMAND-SPECIFICATION.md` sections 1, 3 and 4.
 *
 * `HomeRequirements` holds everything `PlanBrief` holds plus the beginner fields, and records where
 * each value came from (`sources`): the person said it, answered a question, or Tatva assumed it.
 * A field with no `sources` entry is "Not known yet". The rule-based reader and a future model
 * return the same `InterpretResult`; `reader` says which one answered, so the screen can show the
 * honest label. Every object is `.strict()`; no field holds coordinates; strings are capped.
 * Defaults live in the engine (`emptyRequirements`), not in zod, so a patch never fills a value
 * the person did not give.
 */

/** A quote of the person's own words, or an answer label (same limit as `PlanBriefQuote`). */
export const Quote = PlanBriefQuote;
export type Quote = z.infer<typeof Quote>;

/**
 * The fields of `HomeRequirements` a source, quote or question can name: the `PlanBriefField`
 * values plus the beginner fields. `vastu` (from the brief reader) and `vastu_mode` name the same
 * value; the engine records the source under `vastu_mode` (D-BF-0300).
 */
export const RequirementField = z.enum([
  ...PlanBriefField.options,
  'floors',
  'parking_cars',
  'elder_bedroom_ground',
  'attached_baths',
  'vastu_mode',
  'north',
  'units',
  'wishes',
  'plot_area',
]);
export type RequirementField = z.infer<typeof RequirementField>;

/**
 * Where one value came from. `said` (the person's words) and `answered` (a question's answer
 * label) carry the quote; `assumed` (Tatva filled it) has `quote: null`.
 */
export const RequirementSource = z.union([
  z.object({ kind: z.enum(['said', 'answered']), quote: Quote }).strict(),
  z.object({ kind: z.literal('assumed'), quote: z.null() }).strict(),
]);
export type RequirementSource = z.infer<typeof RequirementSource>;
export type RequirementSourceKind = RequirementSource['kind'];

/**
 * Where true north came from, kept apart from `facing` (spec `10`). `user` and `drawing` map one
 * to one to `PlanNorthSource`. `same_as_facing_assumed` is the engine's derived `from_facing`
 * (north read from the facing) and is never written to `PlanScene.north`. There is no model
 * source on purpose: AI never sets orientation (D-BF-0301).
 */
export const RequirementNorthSource = z.enum(['user', 'drawing', 'same_as_facing_assumed']);
export type RequirementNorthSource = z.infer<typeof RequirementNorthSource>;

export const RequirementNorth = z
  .object({
    /** Clockwise from the top of the sheet to true north, in degrees (as `PlanNorth`). */
    bearing_deg: z.number().min(0).lt(360),
    source: RequirementNorthSource,
  })
  .strict();
export type RequirementNorth = z.infer<typeof RequirementNorth>;

/** The plot as a size, with `PlanBrief`'s bounds. */
export const RequirementPlot = z
  .object({
    width_mm: z.number().int().min(3_000).max(60_000),
    depth_mm: z.number().int().min(3_000).max(60_000),
  })
  .strict();
export type RequirementPlot = z.infer<typeof RequirementPlot>;

/** An area the person said ("1200 sq ft", "100 gaj"); not yet a size. */
export const RequirementAreaUnit = z.enum(['sq_ft', 'sq_yd', 'sq_m', 'gaj']);
export type RequirementAreaUnit = z.infer<typeof RequirementAreaUnit>;

export const RequirementPlotArea = z
  .object({ value: z.number().positive().max(10_000_000), unit: RequirementAreaUnit })
  .strict();
export type RequirementPlotArea = z.infer<typeof RequirementPlotArea>;

/**
 * How many floors and how they are used. `layout` null: not stated (one floor reads as `single`,
 * more as `g_plus`, as `homeLayoutOf` does); kept nullable so a brief without `kind` round-trips
 * (D-BF-0309).
 */
export const RequirementFloors = z
  .object({ count: z.literal([1, 2, 3]), layout: PlanHomeLayout.nullable() })
  .strict();
export type RequirementFloors = z.infer<typeof RequirementFloors>;

/** Vastu: follow it, follow it where practical, off, or not known yet (the default). */
export const VastuMode = z.enum(['follow', 'practical', 'off', 'unknown']);
export type VastuMode = z.infer<typeof VastuMode>;

/** One wish in the person's own words, kept and shown as plain text (never as markup). */
export const RequirementWish = z.string().trim().min(1).max(200);

/** The value fields of `HomeRequirements` (shared with `RequirementPatch`). */
const requirementValues = {
  home: HomeKind.nullable(),
  plot: RequirementPlot.nullable(),
  plot_area: RequirementPlotArea.nullable(),
  facing: Facing.nullable(),
  north: RequirementNorth.nullable(),
  floors: RequirementFloors.nullable(),
  /** The per-floor programme, carried for a lossless round trip with `PlanBrief.floors`. */
  floor_programme: z.array(PlanFloorBrief).min(1).max(PLAN_MAX_FLOORS).nullable().optional(),
  stair: PlanStairChoice.nullable().optional(),
  /** 1 to 4, as `PlanBrief` (5 BHK needs a later `PlanBrief` change, D-BF-0306). */
  bedrooms: z.number().int().min(1).max(4).nullable(),
  bathrooms: z.number().int().min(1).max(4).nullable(),
  /** Not more than `bathrooms` and not more than `bedrooms` (D-BF-0308). */
  attached_baths: z.number().int().min(0).max(4).nullable(),
  kitchen: z.enum(['open', 'closed']).nullable(),
  extras: z.array(PlanExtra).max(6),
  priorities: z.array(PlanPriority).max(6),
  parking_cars: z.literal([0, 1, 2]).nullable(),
  elder_bedroom_ground: z.boolean().nullable(),
  vastu_mode: VastuMode,
  /** BF-191 (0.75.0): `PL-VASTU-nn` and the Vastu engine v2 `VR-` ids. */
  vastu_preferences: z.array(VastuRuleId).max(20).optional(),
  /** Default `imperial` (feet and inches, SD-29 recommendation A, D-BF-0302). */
  units: PlanDisplayUnits,
  /** The existing five bands; default `unknown` (D-BF-0303). */
  budget: BudgetBand,
  wishes: z.array(RequirementWish).max(10),
};

export const HOME_REQUIREMENTS_SCHEMA = 'home-req-1';

/** Everything the person wants, with where each value came from. */
export const HomeRequirements = z
  .object({
    schema: z.literal(HOME_REQUIREMENTS_SCHEMA),
    ...requirementValues,
    sources: z.partialRecord(RequirementField, RequirementSource),
  })
  .strict()
  .superRefine((r, ctx) => {
    const issue = (message: string, path: string[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    if (r.attached_baths !== null && r.bathrooms !== null && r.attached_baths > r.bathrooms)
      issue('Attached bathrooms cannot be more than the bathrooms', ['attached_baths']);
    if (r.attached_baths !== null && r.bedrooms !== null && r.attached_baths > r.bedrooms)
      issue('Attached bathrooms cannot be more than the bedrooms', ['attached_baths']);
    if (r.floors && r.floor_programme && r.floors.count !== r.floor_programme.length)
      issue('The floor count and the floors listed do not agree', ['floor_programme']);
    if (r.floors?.layout === 'duplex' && r.floors.count !== 2)
      issue('A duplex has exactly two floors', ['floors']);
  });
export type HomeRequirements = z.infer<typeof HomeRequirements>;

/** The `HomeRequirements` value fields a patch may set (everything except `schema` and `sources`). */
export type RequirementValueKey = keyof typeof requirementValues;
export const REQUIREMENT_VALUE_KEYS = Object.keys(requirementValues) as RequirementValueKey[];

/** One quote in a patch: the words (or answer label) a field's new value came from. */
export const RequirementQuote = z.object({ field: RequirementField, quote: Quote }).strict();
export type RequirementQuote = z.infer<typeof RequirementQuote>;

const optionalValues = Object.fromEntries(
  Object.entries(requirementValues).map(([k, v]) => [k, v.optional()]),
) as { [K in RequirementValueKey]: z.ZodOptional<(typeof requirementValues)[K]> };

/**
 * A change to the requirements: any value field, plus the quotes it came from. A patch never
 * carries `sources`; the engine sets them (`applyRequirementPatch`).
 */
export const RequirementPatch = z
  .object({ ...optionalValues, quotes: z.array(RequirementQuote).max(20) })
  .strict();
export type RequirementPatch = z.infer<typeof RequirementPatch>;

/**
 * A reference to a room without coordinates: by id, by type, or by name (spec `08` section 1).
 * BF-070's resolver turns it into one room or a question.
 */
export const RoomRef = z.union([
  z.object({ id: PlanId }).strict(),
  z.object({ type: RoomType }).strict(),
  z.object({ name: z.string().trim().min(1).max(40) }).strict(),
]);
export type RoomRef = z.infer<typeof RoomRef>;

/** A constraint later commands must respect (shell; BF-070 enforces it). */
export const Lock = z
  .object({
    id: PlanId,
    what: z.enum(['room', 'outer_walls', 'plot', 'room_size']),
    room_ref: RoomRef.optional(),
    created_from: Quote.nullable(),
  })
  .strict();
export type Lock = z.infer<typeof Lock>;

/**
 * The design context sent with every turn (spec `07` section 3). SHELL: BF-070 adds the plan
 * summary and the last turns; only these fields exist now.
 */
export const DesignContext = z
  .object({
    requirements: HomeRequirements,
    locks: z.array(Lock).max(20),
    level_id: PlanId.nullable(),
    selection: z.array(PlanId).max(50),
    units: PlanDisplayUnits,
  })
  .strict();
export type DesignContext = z.infer<typeof DesignContext>;

/** Why a request is refused (spec `08` section 4). */
export const RefusalReason = z.enum([
  'structural',
  'legal_approval',
  'guarantee',
  'out_of_scope',
  'unsafe',
  'injection',
]);
export type RefusalReason = z.infer<typeof RefusalReason>;

/**
 * Which reader produced a result: `rule` drives the label "Understood by Tatva's rule-based reader
 * (not AI)" (D-BF-0304). Required on every branch.
 */
export const InterpretReader = z.enum(['rule', 'model']);
export type InterpretReader = z.infer<typeof InterpretReader>;

const shortText = (max: number) => z.string().trim().min(1).max(max);

export const InterpretQuestionOption = z
  .object({ id: shortText(40), label: shortText(80), patch: RequirementPatch.optional() })
  .strict();
export type InterpretQuestionOption = z.infer<typeof InterpretQuestionOption>;

/** What one turn of the conversation was understood as (spec `08` section 4). */
export const InterpretResult = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('requirements'),
      reader: InterpretReader,
      patch: RequirementPatch,
      quotes: z.array(Quote).max(20),
    })
    .strict(),
  z
    .object({
      kind: z.literal('commands'),
      reader: InterpretReader,
      commands: z.array(PlanToolCall).min(1).max(PLAN_EDIT_MAX_TOOL_CALLS),
      summary: shortText(300),
    })
    .strict(),
  z
    .object({
      kind: z.literal('question'),
      reader: InterpretReader,
      question: shortText(200),
      options: z.array(InterpretQuestionOption).max(6).optional(),
      slot: RequirementField.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('answer'),
      reader: InterpretReader,
      text: shortText(2_000),
      /** Rule ids or table names the answer rests on. */
      sources: z.array(shortText(80)).max(10),
    })
    .strict(),
  z
    .object({
      kind: z.literal('refusal'),
      reader: InterpretReader,
      reason: RefusalReason,
      message: shortText(300),
    })
    .strict(),
  z
    .object({
      kind: z.literal('not_understood'),
      reader: InterpretReader,
      suggestions: z.array(shortText(80)).max(3),
    })
    .strict(),
]);
export type InterpretResult = z.infer<typeof InterpretResult>;

/**
 * BF-020 (contracts 0.74.0, D-BF-0200, REVIEW): one turn of the beginner conversation. `from` says
 * who spoke; a Tatva turn carries the `InterpretResult` it shows (and so its `reader`, which picks
 * the honesty label). Text is shown as plain text only, never as markup. Kept with the project on
 * this device (D-BF-0201); parsed with this schema on every read, so a damaged turn is dropped.
 */
export const PLAN_CONVERSATION_MAX_TURNS = 200;
export const PLAN_CONVERSATION_TEXT_MAX = 2_000;

export const PlanConversationTurn = z
  .object({
    id: z.string().trim().min(1).max(64),
    at: z.iso.datetime({ offset: false }),
    from: z.enum(['person', 'tatva']),
    text: z.string().max(PLAN_CONVERSATION_TEXT_MAX),
    result: InterpretResult.optional(),
  })
  .strict();
export type PlanConversationTurn = z.infer<typeof PlanConversationTurn>;

export const PlanConversation = z
  .object({ turns: z.array(PlanConversationTurn).max(PLAN_CONVERSATION_MAX_TURNS) })
  .strict();
export type PlanConversation = z.infer<typeof PlanConversation>;
