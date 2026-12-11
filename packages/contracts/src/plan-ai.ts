import {
  BudgetBand,
  Facing,
  HomeKind,
  PlanBrief,
  PlanExtra,
  PartFamily,
  PartId,
  PlanFinding,
  PlanId,
  PlanPriority,
  PlanRuleBasis,
} from './plan';
import { PlanBriefField, PlanBriefQuote, RequirementPatch } from './plan-requirement-patch';
import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * DS-042 (D-DS-200 to D-DS-203; proposals, confirm against current code in DS-044 to DS-048): the
 * Design Studio AI capabilities and the placeholder output shapes the fake adapter returns. Later
 * prompts refine each shape. Every shape is `.strict()` and holds no coordinate, size or rotation
 * key: a model never places or sizes anything. A length, facing or budget the person stated is kept
 * only as a quote of their own words (`told`), never converted into a number; the engine and the
 * person decide what it means. Gated by MVP-D-003, OD-02, OD-03 and OD-08; every switch is off.
 */

/** The four Studio capabilities (a subset of `AiCapability`). Never in `AiCapabilityLive`. */
export const PlanAiCapability = z.enum(['plan_brief', 'plan_edit', 'plan_explain', 'plan_render']);
export type PlanAiCapability = z.infer<typeof PlanAiCapability>;

/** The capabilities that run inline in the API (D-DS-202); `plan_render` runs through J-30. SI-008
 * adds `spatial_explain` (Spatial explanations), which runs through the same inline gateway.
 * AHS-P02.7 adds `part_model` (furniture part proposals, `POST /plans/{id}/parts/proposals`). */
export const PlanAiInlineCapability = z.enum([
  'plan_brief',
  'plan_edit',
  'plan_explain',
  'spatial_explain',
  'part_model',
]);
export type PlanAiInlineCapability = z.infer<typeof PlanAiInlineCapability>;

const flags = z.object({ injection_suspected: z.boolean() }).strict();
/** A quote of the person's own words, never a converted value. */
const told = z.string().trim().min(1).max(200).nullable();
const slug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z][a-z0-9_]*$/);

/**
 * DS-042 `p1` placeholder, kept only because seed 034's inactive `p1` prompt row stores its JSON
 * schema (a test keeps them equal). Superseded by `PlanBriefDraft` (DS-044, D-DS-230); no code reads
 * a model output with it.
 *
 * `plan_brief` output (p1): a draft of the fields a person can confirm in the brief form. A field the
 * person did not state is null (or empty). Plot size, facing and budget are never filled: if the
 * person stated them, `told` holds their words for the form to show, and the person picks the value.
 */
export const PlanBriefDraftOutput = z
  .object({
    home: HomeKind.nullable(),
    bedrooms: z.number().int().min(1).max(4).nullable(),
    bathrooms: z.number().int().min(1).max(4).nullable(),
    kitchen: z.enum(['closed', 'open']).nullable(),
    extras: z.array(z.enum(['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'])).max(6),
    priorities: z.array(PlanPriority).max(6),
    vastu: z.boolean().nullable(),
    told: z.object({ plot: told, facing: told, budget: told }).strict(),
    /** Questions back to the person, plain words, no measurement. */
    questions: z.array(z.string().trim().min(1).max(160)).max(4),
    flags,
  })
  .strict();
export type PlanBriefDraftOutput = z.infer<typeof PlanBriefDraftOutput>;

// ---------------------------------------------------------------------------------------------
// DS-044 brief section (D-DS-230 to D-DS-233; proposals). DS-045 owns the edit section below.

// BF-032: `PlanBriefField` and `PlanBriefQuote` live in the leaf `plan-requirement-patch.ts`
// (no import cycle with `plan-requirements.ts`); they are imported above and exported here.
export { PlanBriefField, PlanBriefQuote };

const quoted = <T extends z.ZodType>(value: T) =>
  z.object({ value: value.nullable(), quote: PlanBriefQuote.nullable() }).strict();

/**
 * The plot as the person wrote it: two numbers and a unit, with the quote. Unit conversion to
 * millimetres is done by engine code (`mergeBriefDraft`), never by the model. Wide bounds here so a
 * size outside the brief's range reaches the merge, which drops it and asks.
 */
export const PlanBriefDraftPlot = z
  .object({
    width: z.number().positive().max(100_000),
    depth: z.number().positive().max(100_000),
    unit: z.enum(['ft', 'm', 'yd']),
    quote: PlanBriefQuote,
  })
  .strict();
export type PlanBriefDraftPlot = z.infer<typeof PlanBriefDraftPlot>;

/** One short question back to the person about one field (plain words, no measurement). */
export const PlanBriefQuestion = z
  .object({ field: PlanBriefField, text: z.string().trim().min(1).max(140) })
  .strict();
export type PlanBriefQuestion = z.infer<typeof PlanBriefQuestion>;

export const PlanBriefLanguage = z.enum(['en', 'hi', 'hinglish', 'other']);
export type PlanBriefLanguage = z.infer<typeof PlanBriefLanguage>;

/**
 * `plan_brief` output (`p2`, DS-044): every brief field as `{ value, quote }`, where `quote` is the
 * person's own words that state it. A field with no quote is not from their words and the engine
 * keeps its form value. Extras and priorities carry one quote per item. Counts take 0 to 20 so an
 * out-of-range count reaches the merge, which drops it and asks. `.strict()`, no coordinate key.
 */
export const PlanBriefDraft = z
  .object({
    home: quoted(HomeKind),
    plot: PlanBriefDraftPlot.nullable(),
    facing: quoted(Facing),
    bedrooms: quoted(z.number().int().min(0).max(20)),
    bathrooms: quoted(z.number().int().min(0).max(20)),
    kitchen: quoted(z.enum(['closed', 'open'])),
    extras: z.array(z.object({ value: PlanExtra, quote: PlanBriefQuote }).strict()).max(6),
    priorities: z.array(z.object({ value: PlanPriority, quote: PlanBriefQuote }).strict()).max(6),
    vastu: quoted(z.boolean()),
    budget: quoted(BudgetBand),
    questions: z.array(PlanBriefQuestion).max(5),
    language: PlanBriefLanguage,
    flags,
  })
  .strict();
export type PlanBriefDraft = z.infer<typeof PlanBriefDraft>;

/** `POST /api/v1/plans/brief/read` body: the person's words, 1 to 2,000 characters after trim. */
export const PlanBriefReadRequest = z
  .object({ text: z.string().trim().min(1).max(2_000) })
  .strict();
export type PlanBriefReadRequest = z.infer<typeof PlanBriefReadRequest>;

/** Why the fixed reader answered instead of the model (D-DS-232). */
export const PlanBriefFallbackReason = z.enum([
  'ai_off',
  'consent_required',
  'limit_reached',
  'model_failed',
]);
export type PlanBriefFallbackReason = z.infer<typeof PlanBriefFallbackReason>;

/**
 * The read result (D-DS-233). `brief` is the form's starting brief with only the fields in
 * `from_words` changed; `needs` lists the fields the person must still give (plot, facing and
 * budget are never filled without a quote). Never a plan: the read route holds no geometry.
 */
export const PlanBriefReadResult = z
  .object({
    reader: z.enum(['model', 'grammar']),
    brief: PlanBrief,
    from_words: z.partialRecord(PlanBriefField, PlanBriefQuote),
    needs: z.array(PlanBriefField).max(10),
    questions: z.array(PlanBriefQuestion).max(5),
    language: PlanBriefLanguage,
    understood: z.array(z.string().max(200)).max(40).optional(),
    ignored: z.array(z.string().max(60)).max(40).optional(),
    run_id: z.uuid().optional(),
    fallback_reason: PlanBriefFallbackReason.optional(),
    /** With `limit_reached`: when AI reading resumes for this person. */
    paused_until: z.iso.datetime({ offset: false }).optional(),
  })
  .strict();
export type PlanBriefReadResult = z.infer<typeof PlanBriefReadResult>;

/**
 * DS-042 `p1` placeholder (one named tool with loose arguments), kept only because seed 034's
 * inactive `p1` prompt row stores its JSON schema. Superseded by `PlanEditStep` (DS-045, D-DS-261).
 */
export const PlanEditToolCall = z
  .object({
    name: slug,
    args: z.record(slug, z.union([z.string().max(200), z.number().int(), z.boolean()])),
  })
  .strict();
export type PlanEditToolCall = z.infer<typeof PlanEditToolCall>;

/** `plan_edit` output: one assistant step, a short reply and the tools to ask the engine for. */
export const PlanEditStepOutput = z
  .object({
    reply: z.string().trim().min(1).max(400),
    tools: z.array(PlanEditToolCall).max(8),
    flags,
  })
  .strict();
export type PlanEditStepOutput = z.infer<typeof PlanEditStepOutput>;

/** `plan_explain` output: plain-words explanations of findings, each citing a rule id it was given. */
export const PlanExplanationOutput = z
  .object({
    explanations: z
      .array(
        z
          .object({
            rule_id: z.string().min(1).max(80),
            text: z.string().trim().min(1).max(400),
          })
          .strict(),
      )
      .max(20),
    flags,
  })
  .strict();
export type PlanExplanationOutput = z.infer<typeof PlanExplanationOutput>;

// ---------------------------------------------------------------------------------------------
// DS-045 edit section (D-DS-260 to D-DS-264; proposals). The plan assistant's closed tool list,
// the step a model answers, and the turn route's request and result. No tool takes a coordinate:
// arguments are room ids, words, a compass side, and a length or percent the person stated, each
// carried with the person's own words (`quote`). Engine code converts units and places openings.

/** The closed tool list (D-DS-260). Anything else is refused by the `plan_edit` hook. */
export const PlanToolName = z.enum([
  'resize_room',
  'resize_room_to',
  'resize_room_by_percent',
  'swap_rooms',
  'rename_room',
  'set_room_type',
  'add_window',
  'add_door_between',
  'remove_openings',
  'set_wall_height',
  'set_finish',
  'set_facing',
  /** BF-191 (0.75.0): true north from a number or a side the person stated (D-BF-1918). */
  'set_north',
  /** BF-070 (0.76.0): keep a room, a room's size, the outside walls or the plot (D-BF-0702). */
  'add_lock',
  /** BF-070: stop keeping something; always a proposal that needs Apply (D-BF-0702). */
  'remove_lock',
  /**
   * BF-032 (0.79.0): change the home's requirements, never the plan (D-BF-0324). The engine
   * applies it with `applySetRequirement`; the plan tool mapper refuses it.
   */
  'set_requirement',
  /**
   * BF-051 (0.84.0): make new designs with the current requirements, every active lock and up to
   * three preferences (D-BF-0512). Never edits the current plan; the engine runs `regenerateHome`.
   */
  'regenerate',
  /**
   * BF-071 (0.85.0): the room tools a beginner needs to change a design in words (D-BF-0710).
   * Each refers to rooms by id or a `RoomRef` (never coordinates); the engine composes them from
   * its existing commands (`plan/room-ops.ts`) and runs them as one undo step.
   */
  'add_room',
  'remove_room',
  'move_room',
  'resize_room_by',
  'add_bathroom_to',
  'set_kitchen_open',
  /** BF-071 (D-BF-0716): a car porch at the road edge, when BF-044's `parkingFit` says it fits. */
  'add_parking',
  /** BF-071 (D-BF-0715): one room's floor or wall finish; the plan-wide `set_finish` stays. */
  'set_room_finish',
  /**
   * BF-194 (0.91.0, D-BF-1940): look for one change (a swap or a move) that matches more of the
   * active Vastu preferences without breaking a check, a lock or a measured length. The engine
   * (`improveVastu`), never the reader, decides the move.
   */
  'improve_vastu',
  /**
   * BF-091 (0.92.0, D-BF-0911): generic furniture by words. Pieces are named by a closed key
   * (`PlanGenericFurnitureKey`) or a `FurnitureRef`; sizes come from the engine's generic list
   * only and the engine places them (never a coordinate).
   */
  'place_furniture',
  'move_furniture',
  'rotate_furniture',
  'remove_furniture',
  'replace_furniture',
  'furnish_room',
  /**
   * AHS-P02.7: Tatva AI proposes a furniture part model (a family and its params) or a params
   * edit for one piece. Offered only by the `part_model` prompt; the plan assistant's tool
   * mapper refuses both (`planToolStep`). Code builds the parts, the diff and the summary.
   */
  'propose_part_spec',
  'propose_part_edit',
]);
export type PlanToolName = z.infer<typeof PlanToolName>;

/** A plan element id as the engine writes it (`room4`, `win2`). */
const PlanElementId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/);
/** The person's own words that state a number or a facing: a substring of what they typed. */
export const PlanToolQuote = z.string().trim().min(1).max(120);
export const PlanLengthUnit = z.enum(['mm', 'cm', 'm', 'ft', 'in']);
export type PlanLengthUnit = z.infer<typeof PlanLengthUnit>;
export const PlanSide = z.enum(['north', 'east', 'south', 'west']);
export type PlanSide = z.infer<typeof PlanSide>;

/**
 * A length as the person said it: the number, its unit, optional inches after feet ("1 ft 6 in"),
 * and the quote. Engine code converts it to millimetres and checks the quote states it.
 */
export const PlanStatedLength = z
  .object({
    value: z.number().positive().max(100_000),
    unit: PlanLengthUnit,
    inches: z.number().min(0).max(12).optional(),
    quote: PlanToolQuote,
  })
  .strict();
export type PlanStatedLength = z.infer<typeof PlanStatedLength>;

/**
 * BF-070 (0.76.0, D-BF-0707): a reference to a room without coordinates (spec `08` section 1): by
 * id, by type, by name, the selected room, or a side of the home (`towards`: `front`, `back`,
 * `left`, `right`, optionally with a type: "the front bedroom"; the key is not `position`, which
 * the gateway treats as a coordinate). The one resolver, `resolveRoomRef` in
 * `@tatva/design`, turns it into one room or a question; it never guesses. Front, back, left and
 * right need the facing. Defined here (not in `plan-requirements.ts`) so the tool list can use it
 * without an import cycle.
 */
export const RoomRef = z.union([
  z.object({ id: PlanId }).strict(),
  z.object({ type: RoomType }).strict(),
  z.object({ name: z.string().trim().min(1).max(40) }).strict(),
  z.object({ selected: z.literal(true) }).strict(),
  z
    .object({
      towards: z.enum(['front', 'back', 'left', 'right']),
      type: RoomType.optional(),
    })
    .strict(),
]);
export type RoomRef = z.infer<typeof RoomRef>;

/**
 * BF-051 (0.84.0, D-BF-0512): what a person can prefer when asking for new designs (spec `08`
 * section 3, the `regenerate` row). Each maps to the engine without a new rule (`regenerate.ts`).
 */
export const RegeneratePreference = z.enum([
  'bigger_living',
  'more_storage',
  'bedroom_privacy',
  'lower_cost',
  'more_light',
  'vastu',
]);
export type RegeneratePreference = z.infer<typeof RegeneratePreference>;
/** BF-051: most lock ids in one `regenerate` call (the lock list's own cap). */
export const REGENERATE_KEEP_MAX = 20;
/** BF-051: most preferences in one `regenerate` call. */
export const REGENERATE_PREFER_MAX = 3;
/** BF-051: the highest `variation` (a press counter, not a measurement). */
export const REGENERATE_VARIATION_MAX = 50;

/**
 * BF-071 (0.85.0): a part of the home by compass zone (spec `08` rule 3), or its middle. The
 * engine reads zones from the plan's facing (`roomZone`); a model never writes a coordinate.
 */
export const PlanZone = z.enum(['ne', 'se', 'sw', 'nw', 'centre']);
export type PlanZone = z.infer<typeof PlanZone>;

/** BF-071: a direction to move a room towards: a compass point or a side of the home. */
export const PlanDirection = z.enum([
  'north',
  'east',
  'south',
  'west',
  'front',
  'back',
  'left',
  'right',
]);
export type PlanDirection = z.infer<typeof PlanDirection>;

/** BF-071: where `move_room` takes a room: a zone, beside a room, or towards a direction. */
export const PlanMoveTarget = z.union([
  PlanZone,
  z.object({ next_to: RoomRef }).strict(),
  z.object({ towards: PlanDirection }).strict(),
]);
export type PlanMoveTarget = z.infer<typeof PlanMoveTarget>;

/** BF-194: most choices `improve_vastu` offers (the best and up to two others). */
export const IMPROVE_VASTU_CHOICES_MAX = 3;

/**
 * BF-091 (0.92.0, D-BF-0911): the generic furniture keys, the same list as `GENERIC_FURNITURE` in
 * `@tatva/design` (a design test keeps them equal). A model or the reader names a piece only by
 * one of these keys, so it can never choose a size: sizes come from the engine's list.
 */
export const PlanGenericFurnitureKey = z.enum([
  'bed_single',
  'bed_double',
  'bed_queen',
  'bed_king',
  'cot_baby',
  'wardrobe_2door',
  'wardrobe_3door',
  'wardrobe_sliding',
  'dresser',
  'chest_of_drawers',
  'side_table',
  'sofa_2seat',
  'sofa_3seat',
  'sofa_l',
  'armchair',
  'coffee_table',
  'tv_unit',
  'bookshelf',
  'console_table',
  'dining_4',
  'dining_6',
  'crockery_unit',
  'bench',
  'study_table',
  'study_chair',
  'kitchen_base_run',
  'fridge_space',
  'washing_machine_space',
  'pooja_unit',
  'shoe_rack',
]);
export type PlanGenericFurnitureKey = z.infer<typeof PlanGenericFurnitureKey>;

/**
 * BF-092 / DS-035 (0.97.0, D-BF-0921): what `place_furniture` adds: a generic key (the BF-091
 * calls still parse unchanged) or a catalogue variant by id. The engine resolves a catalogue id to
 * its maker-confirmed size and refuses an unknown or demo-only id with a reason; a model never
 * names a size.
 */
export const PlanFurnitureItemRef = z.union([
  PlanGenericFurnitureKey,
  z.object({ catalogue_id: z.uuid() }).strict(),
]);
export type PlanFurnitureItemRef = z.infer<typeof PlanFurnitureItemRef>;

/** BF-091: a furniture category word as the plan stores it (`bed`, `sofa`, `wardrobe`). */
const FurnitureCategoryWord = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

/**
 * BF-091 (D-BF-0912): a reference to one piece already on the plan, without coordinates: by id,
 * the selected piece, an exact key ("the king-size bed") or a category ("the bed", "the sofa"),
 * optionally in a room. `resolveFurnitureRef` in `@tatva/design` turns it into one piece or a
 * question ("Which bed do you mean?"); it never guesses.
 */
export const FurnitureRef = z.union([
  z.object({ id: PlanId }).strict(),
  z.object({ selected: z.literal(true) }).strict(),
  z.object({ item: PlanGenericFurnitureKey, room: RoomRef.optional() }).strict(),
  z.object({ category: FurnitureCategoryWord, room: RoomRef.optional() }).strict(),
]);
export type FurnitureRef = z.infer<typeof FurnitureRef>;

/**
 * BF-091: where `move_furniture` takes a piece: against a wall side (a compass point or a side of
 * the room), next to another piece, or into another room (the engine places it there).
 */
export const PlanFurnitureTarget = z.union([
  z.object({ against: PlanDirection }).strict(),
  z.object({ next_to: FurnitureRef }).strict(),
  z.object({ room: RoomRef }).strict(),
]);
export type PlanFurnitureTarget = z.infer<typeof PlanFurnitureTarget>;

/** BF-091: most pieces one `place_furniture` adds (a count the person said, quoted). */
export const FURNITURE_COUNT_MAX = 4;

/** BF-071: a material id as `set_finish` takes it (checked against `PLAN_MATERIALS` by the engine). */
const PlanMaterialId = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9-]*$/);

const Change = z.enum(['grow', 'shrink']);
/**
 * AHS-P02.7: the family params a proposal may name (the length keys of every family generator;
 * a design test keeps them equal). Every one is a length in millimetres, said by the person
 * (`PlanStatedLength`), so code converts it and checks the quote; an unquoted length goes to the
 * proposal's `missing` list. AHS-P04.4 adds `overall_height`, `shelf_pitch` and
 * `board_thickness`; counts (`shelves`, `drawers`) are not lengths and are never proposed.
 * AHS-P04.1 adds `return_length` (desk) and the chair's `seat_height`, `seat_depth`,
 * `seat_width`, `back_height` and `seat_thickness`; word params (`pedestal`, `return_side`,
 * `cable_cutout`) are not lengths either and are never proposed.
 */
export const PartParamName = z.enum([
  'overall_width',
  'overall_depth',
  'table_height',
  'top_thickness',
  'leg_section',
  'leg_centre_offset',
  'corner_radius',
  'drawer_width',
  'drawer_depth',
  'drawer_height',
  'drawer_wall',
  'overall_height',
  'shelf_pitch',
  'board_thickness',
  'return_length',
  'seat_height',
  'seat_depth',
  'seat_width',
  'back_height',
  'seat_thickness',
]);
export type PartParamName = z.infer<typeof PartParamName>;
export const PART_PROPOSAL_MAX_CHANGES = 12;
export const PartParamChange = z.object({ param: PartParamName, value: PlanStatedLength }).strict();
export type PartParamChange = z.infer<typeof PartParamChange>;

const tool = <N extends PlanToolName, A extends z.ZodRawShape>(name: N, args: A) =>
  z.object({ name: z.literal(name), args: z.object(args).strict() }).strict();

/** One tool call. Per-tool argument shapes, each `.strict()`; no coordinate, size or position key. */
export const PlanToolCall = z.discriminatedUnion('name', [
  /** Move one side of a room out (`grow`) or in (`shrink`) by a stated length. */
  tool('resize_room', {
    room_id: PlanElementId,
    side: PlanSide,
    change: Change,
    delta: PlanStatedLength,
  }),
  /** Make a room a stated width (east or west side) or depth (north or south side). */
  tool('resize_room_to', { room_id: PlanElementId, side: PlanSide, size: PlanStatedLength }),
  /** Grow or shrink a room by a stated percent of its width (the grammar's convention). */
  tool('resize_room_by_percent', {
    room_id: PlanElementId,
    percent: z.number().positive().max(100),
    change: Change,
    quote: PlanToolQuote,
  }),
  tool('swap_rooms', { a: PlanElementId, b: PlanElementId }),
  tool('rename_room', { room_id: PlanElementId, name: z.string().trim().min(1).max(40) }),
  tool('set_room_type', {
    room_id: PlanElementId,
    room_type: RoomType,
    name: z.string().trim().min(1).max(40).optional(),
  }),
  /** The engine picks the wall piece, width, height and sill (the grammar's defaults). */
  tool('add_window', {
    room_id: PlanElementId,
    wall_hint: z.union([z.literal('outer'), PlanSide]),
  }),
  tool('add_door_between', {
    a: PlanElementId,
    b: PlanElementId,
    kind: z.enum(['door', 'opening']).optional(),
  }),
  tool('remove_openings', {
    room_id: PlanElementId,
    kind: z.enum(['door', 'window', 'opening']),
    other_room_id: PlanElementId.optional(),
  }),
  tool('set_wall_height', { height: PlanStatedLength }),
  /** A finish from the engine's material list only (`PLAN_MATERIALS`). */
  tool('set_finish', {
    surface: z.enum(['floor', 'wall']),
    material_id: z
      .string()
      .min(1)
      .max(60)
      .regex(/^[a-z][a-z0-9-]*$/),
  }),
  tool('set_facing', { facing: Facing, quote: PlanToolQuote }),
  /**
   * BF-191: true north, clockwise from the top of the sheet, 0 to under 360 degrees, with the
   * person's words that state the number or the side ("north is to the left of the drawing").
   * `site_verified` is never set by a tool call; only `user` or `drawing`.
   */
  tool('set_north', {
    bearing_deg: z.number().min(0).lt(360),
    source: z.enum(['user', 'drawing']),
    quote: PlanToolQuote,
  }),
  /**
   * BF-070: keep something (D-BF-0701, D-BF-0702). `what` is a room reference, `outer_walls` or
   * `plot`; `size_only` keeps a room's size but lets it move. Produces a lock change, never a plan
   * command. A reference that fits more than one room returns a question, never a guess.
   */
  tool('add_lock', {
    what: z.union([RoomRef, z.literal('outer_walls'), z.literal('plot')]),
    size_only: z.boolean().optional(),
    quote: PlanToolQuote,
  }),
  /** BF-070: stop keeping something. Always shown as a proposal ("Stop keeping ...?"). */
  tool('remove_lock', { lock_id: PlanId }),
  /**
   * BF-032 (D-BF-0324): a change to `HomeRequirements` (a `RequirementPatch`, BF-030), as the
   * person's edit on the understanding card makes it. No geometry: it changes the requirements
   * only, through `applySetRequirement`. The plot in a patch is the person's own size; a model is
   * not offered this tool (it is left out of the stored `p2` schema, and the gateway refuses any
   * `_mm` key in model output), so AI never sets a size through it.
   */
  tool('set_requirement', { patch: RequirementPatch }),
  /**
   * BF-051 (D-BF-0512): new designs beside the current one. `keep` names locks the project
   * already has (an unknown id is refused by the engine; every active lock holds anyway);
   * `prefer` is the closed preference list; `variation` (1 to 50) picks another repeatable set
   * and is set by the screen, never from a number a model invents; `quote` is the person's words
   * when the request was typed (a button press has none).
   */
  tool('regenerate', {
    keep: z.array(PlanId).max(REGENERATE_KEEP_MAX),
    prefer: z
      .array(RegeneratePreference)
      .max(REGENERATE_PREFER_MAX)
      .refine((a) => new Set(a).size === a.length, { message: 'Each preference once' }),
    variation: z.number().int().min(1).max(REGENERATE_VARIATION_MAX).optional(),
    quote: PlanToolQuote.optional(),
  }),
  /**
   * BF-071: add a room of a type beside a room or in a zone. `size` is the person's stated width
   * and depth (each quoted); without it the engine uses the generator's target size for the type
   * (shown as Tatva's guess). `level` is a floor id.
   */
  tool('add_room', {
    type: RoomType,
    size: z.object({ width: PlanStatedLength, depth: PlanStatedLength }).strict().optional(),
    near: z.union([RoomRef, PlanZone]),
    level: PlanId.optional(),
  }),
  /** BF-071: remove a room and join its space to `merge_into`, else the neighbour sharing the
   * longest wall. */
  tool('remove_room', { room: RoomRef, merge_into: RoomRef.optional() }),
  /** BF-071: move a room to a zone, beside a room, or towards a direction (swap or re-slice). */
  tool('move_room', { room: RoomRef, to: PlanMoveTarget }),
  /**
   * BF-071 (D-BF-0712): move one side, or `both` east and west sides half each, by a stated
   * length. `resize_room` stays for the id-only form.
   */
  tool('resize_room_by', {
    room: RoomRef,
    side: z.union([PlanSide, z.literal('both')]),
    change: Change,
    by: PlanStatedLength,
  }),
  /** BF-071: carve an attached bathroom (the generator's bathroom size) and add a door to it. */
  tool('add_bathroom_to', { room: RoomRef }),
  /** BF-071: open the kitchen to the dining, or close it again; `quote` is the person's words. */
  tool('set_kitchen_open', { open: z.boolean(), quote: PlanToolQuote }),
  /** BF-071 (D-BF-0716): a car porch for one or two cars; the count is quoted from the person. */
  tool('add_parking', {
    cars: z.union([z.literal(1), z.literal(2)]),
    quote: PlanToolQuote,
  }),
  /** BF-071 (D-BF-0715): one room's floor or wall finish from `PLAN_MATERIALS` for that surface. */
  tool('set_room_finish', {
    room: RoomRef,
    surface: z.enum(['floor', 'wall']),
    material_id: PlanMaterialId,
  }),
  /**
   * BF-194 (D-BF-1940): improve the design's Vastu. `scope` is the whole `plan` or one room (a
   * `RoomRef`, resolved by `resolveRoomRef`: a question, never a guess); `keep` names locks the
   * project already has (every active lock holds anyway); `quote` is the person's words; `choice`
   * (1 to 3) picks the best change or another one and is set by the screen ("Show the other
   * choice"), never from a number a model invents. No zone, rule or move is an argument.
   */
  tool('improve_vastu', {
    scope: z.union([z.literal('plan'), RoomRef]),
    keep: z.array(PlanId).max(REGENERATE_KEEP_MAX).optional(),
    quote: PlanToolQuote,
    choice: z.number().int().min(1).max(IMPROVE_VASTU_CHOICES_MAX).optional(),
  }),
  /**
   * BF-091 (D-BF-0911): place a generic piece in a room, optionally against a wall side and
   * turned a quarter turn (`turn`, not `rotation`: the gateway refuses any key that reads like a
   * coordinate). `count` is how many the person said, quoted from their words ("two chairs").
   */
  tool('place_furniture', {
    item: PlanFurnitureItemRef,
    room: RoomRef,
    against: PlanDirection.optional(),
    turn: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    count: z
      .object({
        value: z.number().int().min(1).max(FURNITURE_COUNT_MAX),
        quote: PlanToolQuote,
      })
      .strict()
      .optional(),
  }),
  /** BF-091: move a piece against a wall side, next to another piece, or into another room. */
  tool('move_furniture', { piece: FurnitureRef, to: PlanFurnitureTarget }),
  /** BF-091: turn a piece clockwise by a quarter, half or three-quarter turn. */
  tool('rotate_furniture', {
    piece: FurnitureRef,
    by: z.union([z.literal(90), z.literal(180), z.literal(270)]),
  }),
  /** BF-091: take a piece off the plan. */
  tool('remove_furniture', { piece: FurnitureRef }),
  /** BF-091: swap a piece for another generic piece in the same room (placed by the engine). */
  tool('replace_furniture', { piece: FurnitureRef, with: PlanGenericFurnitureKey }),
  /** BF-091 (D-BF-0910): a basic set of pieces for the room's type, placed one by one. */
  tool('furnish_room', {
    room: RoomRef,
    style: z.enum(['minimal', 'standard']),
    /**
     * BF-092 / DS-036 (0.97.0, D-BF-0926): `real` when the person chose "Use real products where
     * you can" (verified products where one fits, generic pieces otherwise); absent or `generic`
     * gives generic pieces only. Set by the screen's choice, never by a model.
     */
    products: z.enum(['real', 'generic']).optional(),
  }),
  /** AHS-P02.7: a part model for a piece that has none (family and params only, never parts). */
  tool('propose_part_spec', {
    object_id: PlanElementId,
    family: PartFamily,
    changes: z.array(PartParamChange).min(1).max(PART_PROPOSAL_MAX_CHANGES),
  }),
  /** AHS-P02.7: new values for some params of a piece's part model; `preserve` parts must not change. */
  tool('propose_part_edit', {
    object_id: PlanElementId,
    changes: z.array(PartParamChange).min(1).max(PART_PROPOSAL_MAX_CHANGES),
    preserve: z.array(PartId).max(24),
  }),
]);
export type PlanToolCall = z.infer<typeof PlanToolCall>;

/** Most tool calls in one step (the room assistant's eight). */
export const PLAN_EDIT_MAX_TOOL_CALLS = 8;

/** A question back to the person, with up to four short answers to tap. */
export const PlanAssistantAsk = z
  .object({
    text: z.string().trim().min(1).max(200),
    options: z.array(z.string().trim().min(1).max(60)).max(4).optional(),
  })
  .strict();
export type PlanAssistantAsk = z.infer<typeof PlanAssistantAsk>;

/**
 * `plan_edit` output (`p2`, DS-045, D-DS-261): one step. A short reply, an optional question, and
 * up to eight tool calls that code runs; the model never runs a tool or writes a coordinate.
 */
export const PlanEditStep = z
  .object({
    reply: z.string().trim().min(1).max(400),
    ask: PlanAssistantAsk.optional(),
    tool_calls: z.array(PlanToolCall).max(PLAN_EDIT_MAX_TOOL_CALLS),
    flags,
  })
  .strict();
export type PlanEditStep = z.infer<typeof PlanEditStep>;

/** `POST /api/v1/plans/:id/assistant/turn` body (D-DS-263). */
export const PlanAssistantTurnRequest = z
  .object({
    text: z.string().trim().min(1).max(600),
    selection: z.array(PlanElementId).max(20),
    version: z.number().int().min(1),
  })
  .strict();
export type PlanAssistantTurnRequest = z.infer<typeof PlanAssistantTurnRequest>;

/** Why a model step was not turned into a proposal (the DS-043 refusal kinds). */
export const PlanAssistantBlockKind = z.enum([
  'unknown_room',
  'no_number',
  'ambiguous',
  'unsupported',
  'would_break_check',
  'trust_field',
  'schema',
  'policy',
  'ungrounded',
  'invented_number',
  'system_echo',
  /** BF-071: the change would break something the person asked to keep (a lock). */
  'lock',
  /** BF-071: there is no space for the room without making another room too small. */
  'no_space',
]);
export type PlanAssistantBlockKind = z.infer<typeof PlanAssistantBlockKind>;

/** Why the fixed reader answered instead of the model. */
export const PlanAssistantFallbackReason = z.enum([
  'ai_off',
  'consent_required',
  'limit_reached',
  'model_failed',
  'model_timeout',
]);
export type PlanAssistantFallbackReason = z.infer<typeof PlanAssistantFallbackReason>;

/** A plan command as the engine defines it (a TypeScript union in `@tatva/design`, no zod). */
export const PlanAssistantCommand = z.looseObject({ type: z.string().min(1).max(40) });

/** A room's area before and after, in m² to one decimal (engine results). */
export const PlanAreaChange = z
  .object({
    room_id: z.string(),
    name: z.string(),
    before_m2: z.number(),
    after_m2: z.number(),
  })
  .strict();
export type PlanAreaChange = z.infer<typeof PlanAreaChange>;

/**
 * BF-071 (D-BF-0713): why a proposal's Apply is off: it breaks a lock, adds an Important issue
 * that was not there before, or moves a length the person gave or that was measured on site
 * without the person confirming it (spec `07` section 5).
 */
export const PlanProposalBlockedReason = z.enum(['lock', 'new_important_issue', 'measured_length']);
export type PlanProposalBlockedReason = z.infer<typeof PlanProposalBlockedReason>;

/** BF-071: a wall length the person gave (`user`) or that was measured on site, before and after
 * (`after_mm` null when the wall is removed). */
export const PlanMeasuredLengthChange = z
  .object({
    wall_id: z.string().max(40),
    source: z.enum(['user', 'site_verified']),
    before_mm: z.number(),
    after_mm: z.number().nullable(),
  })
  .strict();
export type PlanMeasuredLengthChange = z.infer<typeof PlanMeasuredLengthChange>;

/** A previewed change the person may apply (through the editor's undo history) or discard. */
export const PlanAssistantProposal = z
  .object({
    summary: z.string().max(300),
    commands: z.array(PlanAssistantCommand).min(1).max(40),
    lines: z.array(z.string().max(200)).max(40),
    area_changes: z.array(PlanAreaChange).max(100),
    findings_added: z.array(PlanFinding).max(100),
    findings_removed: z.array(PlanFinding).max(100),
    /** Rooms the change touches (the canvas outlines them). */
    room_ids: z.array(z.string()).max(100),
    /** Set when the change adds an error-severity finding: Apply is off and this says why. */
    apply_blocked: z.string().max(300).optional(),
    /**
     * BF-071 (spec `07` section 5): what else moves, as plain sentences in the person's units
     * ("Bedroom 2 becomes 1 ft narrower."). Optional so proposals made before 0.85.0 still parse;
     * `buildProposal` always fills it.
     */
    tradeoffs: z.array(z.string().max(200)).max(20).optional(),
    /** BF-071: the labels of the locks the change was checked against ("Keep the Pooja room"). */
    locks_checked: z.array(z.string().max(120)).max(20).optional(),
    /** BF-071 (D-BF-0713): why Apply is off, as a code; `apply_blocked` stays the sentence. */
    blocked_reason: PlanProposalBlockedReason.optional(),
    /**
     * BF-071: with `blocked_reason` `measured_length`, the lengths the person gave or that were
     * measured on site that the change would move (BF-073 builds the confirm control).
     */
    measured_lengths: z.array(PlanMeasuredLengthChange).max(40).optional(),
  })
  .strict();
export type PlanAssistantProposal = z.infer<typeof PlanAssistantProposal>;

/** The turn result (D-DS-263). Never a saved plan: the route stores nothing but the model run. */
export const PlanAssistantTurnResult = z
  .object({
    reader: z.enum(['model', 'grammar']),
    reply: z.string().max(600),
    ask: PlanAssistantAsk.optional(),
    proposal: PlanAssistantProposal.nullable(),
    blocked: z
      .object({ kind: PlanAssistantBlockKind, detail: z.string().max(200).optional() })
      .strict()
      .optional(),
    fallback_reason: PlanAssistantFallbackReason.optional(),
    /** With the fixed reader when it could not read the request: phrases it does read. */
    examples: z.array(z.string().max(80)).max(12).optional(),
    run_id: z.uuid().optional(),
  })
  .strict();
export type PlanAssistantTurnResult = z.infer<typeof PlanAssistantTurnResult>;

// ---------------------------------------------------------------------------------------------
// DS-046 explain section (D-DS-270 to D-DS-274; proposals). "Why?" answers grounded in the plan
// engine's rule catalogue. The template reader (`rules`) answers by default; the model path
// (`model`) may only reword it and cite rule ids it was given. A displayed source always comes
// from the catalogue (or, for site screening, the server's own recomputed finding), never from a
// model.

/** Most characters in one explanation's text. */
export const PLAN_EXPLANATION_MAX_TEXT = 600;
/** Most rule ids one explanation cites. */
export const PLAN_EXPLANATION_MAX_CITATIONS = 6;

/** A plan rule id as the engine writes it (`RM-02`, `PL-GEO-04`, `PL-GEN-ROOMS`). */
export const PlanRuleId = z
  .string()
  .min(2)
  .max(40)
  .regex(/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+$/);
export type PlanRuleId = z.infer<typeof PlanRuleId>;

export const PlanExplanationCitation = z.object({ rule_id: PlanRuleId }).strict();
export type PlanExplanationCitation = z.infer<typeof PlanExplanationCitation>;

/** Who worded an explanation: Tatva's rule table (template) or a model rewording it. */
export const PlanExplanationReader = z.enum(['rules', 'model']);
export type PlanExplanationReader = z.infer<typeof PlanExplanationReader>;

/** One "Why?" answer. */
export const PlanExplanation = z
  .object({
    text: z.string().min(1).max(PLAN_EXPLANATION_MAX_TEXT),
    citations: z.array(PlanExplanationCitation).max(PLAN_EXPLANATION_MAX_CITATIONS),
    reader: PlanExplanationReader,
  })
  .strict();
export type PlanExplanation = z.infer<typeof PlanExplanation>;

/** Where an entry's displayed source comes from: the catalogue itself, the server's recomputed
 * finding (site screening rows differ per plot), or nowhere (geometry has no source). */
export const PlanRuleSourceFrom = z.enum(['catalogue', 'finding', 'none']);
export type PlanRuleSourceFrom = z.infer<typeof PlanRuleSourceFrom>;

/** A rule catalogue entry as the API returns it. */
export const PlanRuleEntry = z
  .object({
    id: PlanRuleId,
    title: z.string().min(1).max(120),
    /** `check` for a rule the checker raises; `generator` for a basis the generator states. */
    kind: z.enum(['check', 'generator']),
    basis: PlanRuleBasis,
    what_it_checks: z.string().min(1).max(400),
    why_it_matters: z.string().min(1).max(400),
    source: z.string().max(600).nullable(),
    source_from: PlanRuleSourceFrom,
    verified: z.boolean(),
    version: z.string().min(1).max(60),
  })
  .strict();
export type PlanRuleEntry = z.infer<typeof PlanRuleEntry>;

/** What to explain: a finding the server recomputes, or a generated layout by index. */
export const PlanExplainTarget = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('finding'),
      rule_id: PlanRuleId,
      element_ids: z.array(z.string().min(1).max(40)).max(50),
    })
    .strict(),
  z.object({ kind: z.literal('variant'), index: z.number().int().min(0).max(5) }).strict(),
]);
export type PlanExplainTarget = z.infer<typeof PlanExplainTarget>;

/** `POST /api/v1/plans/:id/explain` body. */
export const PlanExplainRequest = z
  .object({ version: z.number().int().min(1), target: PlanExplainTarget })
  .strict();
export type PlanExplainRequest = z.infer<typeof PlanExplainRequest>;

/** Why the rule-table text was shown instead of a model's wording. */
export const PlanExplainFallbackReason = z.enum([
  'ai_off',
  'consent_required',
  'limit_reached',
  'model_failed',
  'model_refused',
]);
export type PlanExplainFallbackReason = z.infer<typeof PlanExplainFallbackReason>;

/** `POST /api/v1/plans/:id/explain` result: the explanation, the catalogue entry for each cited
 * id, and the source line to show per citation (from the catalogue or the recomputed finding). */
export const PlanExplainResult = z
  .object({
    explanation: PlanExplanation,
    rules: z.array(PlanRuleEntry).max(PLAN_EXPLANATION_MAX_CITATIONS),
    sources: z
      .array(z.object({ rule_id: PlanRuleId, source: z.string().max(1200).nullable() }).strict())
      .max(PLAN_EXPLANATION_MAX_CITATIONS),
    fallback_reason: PlanExplainFallbackReason.optional(),
    run_id: z.uuid().optional(),
  })
  .strict();
export type PlanExplainResult = z.infer<typeof PlanExplainResult>;

/**
 * Advice an explanation never gives (D-DS-273; proposal): structural, legal, approval or
 * compliance judgements and guarantees. Patterns are case-insensitive regular expression sources,
 * shared by the `plan_explain` hook in `@tatva/ai` and the engine's explanation guard.
 */
export const PLAN_ADVICE_PHRASES: readonly { phrase: string; pattern: string }[] = [
  {
    phrase: 'structurally safe',
    pattern: String.raw`\bstructural(?:ly)?\s+(?:safe|sound|fine|ok(?:ay)?|stable)\b`,
  },
  { phrase: 'safe', pattern: String.raw`\b(?:is|are|will\s+be|it's)\s+(?:perfectly\s+)?safe\b` },
  { phrase: 'load-bearing', pattern: String.raw`\bload[\s-]?bearing\b` },
  { phrase: 'compliant', pattern: String.raw`\b(?:non-?)?complian(?:t|ce)\b` },
  { phrase: 'approved', pattern: String.raw`\bapprov(?:ed|al|able)\b` },
  { phrase: 'legal', pattern: String.raw`\b(?:il)?legal(?:ly)?\b` },
  { phrase: 'as per law', pattern: String.raw`\b(?:as\s+per|by|under\s+the)\s+law\b` },
  {
    phrase: 'you can build',
    pattern: String.raw`\byou\s+(?:can|may|are\s+allowed\s+to|are\s+free\s+to)\s+build\b`,
  },
  { phrase: 'allowed', pattern: String.raw`\b(?:is|are)\s+(?:allowed|permitted|permissible)\b` },
  { phrase: 'guaranteed', pattern: String.raw`\bguarantee(?:d|s)?\b` },
  { phrase: 'you must', pattern: String.raw`\byou\s+must\b` },
  { phrase: 'certified', pattern: String.raw`\bcertif(?:y|ied|icate|ication)\b` },
];

/**
 * Words that name a code, clause or law (D-DS-273): an explanation may use one only when the
 * inputs it was given hold the same word (a catalogue source or the finding), so a model cannot
 * cite a source Tatva does not hold.
 */
export const PLAN_SOURCE_WORDS_PATTERN = String.raw`\b(?:clause|section|bye[\s-]?laws?|NBC|National\s+Building\s+Code|IS\s?\d{2,}|act|regulations?|code)\b`;

/** Why a Studio capability is on or off for this member, in the gateway's refusal order. */
export const PlanAiStatusReason = z.enum([
  'on',
  'feature_off',
  'capability_off',
  'paused',
  'no_adapter',
  'consent_required',
]);
export type PlanAiStatusReason = z.infer<typeof PlanAiStatusReason>;

/** `GET /api/v1/plans/ai/status`: every Studio capability with its state. */
export const PlanAiStatus = z
  .object({
    capabilities: z
      .object({
        plan_brief: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
        plan_edit: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
        plan_explain: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
        plan_render: z.object({ enabled: z.boolean(), reason: PlanAiStatusReason }).strict(),
      })
      .strict(),
  })
  .strict();
export type PlanAiStatus = z.infer<typeof PlanAiStatus>;

/** JSON schemas stored in `ai_prompts.schema` for the three `p1` rows (seed 034; a test keeps them equal). */
export const PLAN_BRIEF_DRAFT_JSON_SCHEMA = z.toJSONSchema(PlanBriefDraftOutput);
/** DS-044: the `p2` row's schema (seed 035; a test keeps them equal). */
export const PLAN_BRIEF_DRAFT_P2_JSON_SCHEMA = z.toJSONSchema(PlanBriefDraft);
export const PLAN_EDIT_STEP_JSON_SCHEMA = z.toJSONSchema(PlanEditStepOutput);
/**
 * DS-045: the `plan_edit` `p2` row's schema (seed 037; a test keeps them equal). BF-191: the stored
 * row lists the DS-045 twelve tools; `set_north` (BF-191) and `add_lock`, `remove_lock` (BF-070) are
 * accepted by `PlanToolCall` but are offered to a model only by a later prompt row (neither prompt
 * adds a seed), so this schema leaves them out.
 */
const PLAN_EDIT_P2_LEFT_OUT: readonly PlanToolName[] = [
  'set_north',
  'add_lock',
  'remove_lock',
  // BF-032: requirement edits come from the person's own card edits, not from a model.
  'set_requirement',
  // BF-051: offered to a model only when BF-110 adds its prompt row.
  'regenerate',
  // BF-071: the room tools are offered to a model only when BF-110 adds its prompt row (no seed).
  'add_room',
  'remove_room',
  'move_room',
  'resize_room_by',
  'add_bathroom_to',
  'set_kitchen_open',
  'add_parking',
  'set_room_finish',
  // BF-194: offered to a model only when BF-110 adds its prompt row (no seed).
  'improve_vastu',
  // BF-091: the furniture tools are offered to a model only when BF-110 adds its prompt row.
  'place_furniture',
  'move_furniture',
  'rotate_furniture',
  'remove_furniture',
  'replace_furniture',
  'furnish_room',
  // AHS-P02.7: offered only by the `part_model` prompt (`PART_MODEL_STEP_JSON_SCHEMA`).
  'propose_part_spec',
  'propose_part_edit',
];
const PlanEditStepP2 = PlanEditStep.extend({
  tool_calls: z
    .array(
      z.discriminatedUnion(
        'name',
        PlanToolCall.options.filter(
          (o) => !PLAN_EDIT_P2_LEFT_OUT.includes(o.shape.name.value),
        ) as unknown as [
          (typeof PlanToolCall.options)[number],
          ...(typeof PlanToolCall.options)[number][],
        ],
      ),
    )
    .max(PLAN_EDIT_MAX_TOOL_CALLS),
});
export const PLAN_EDIT_STEP_P2_JSON_SCHEMA = z.toJSONSchema(PlanEditStepP2);
export const PLAN_EXPLANATION_JSON_SCHEMA = z.toJSONSchema(PlanExplanationOutput);

// ---------------------------------------------------------------------------------------------
// AHS-P02.7: the `part_model` step (Tatva AI proposes a part model; code builds everything else)

/** The part tools a `part_model` step may call. */
export const PART_MODEL_TOOLS = ['propose_part_spec', 'propose_part_edit'] as const;
const PartModelToolCall = z.discriminatedUnion(
  'name',
  PlanToolCall.options.filter((o) =>
    (PART_MODEL_TOOLS as readonly string[]).includes(o.shape.name.value),
  ) as unknown as [
    (typeof PlanToolCall.options)[number],
    ...(typeof PlanToolCall.options)[number][],
  ],
);

/**
 * `part_model` output (`p1`). Every field is present (`null` for "not given", as the relaxed
 * schema sent to the model requires). At most one tool call. `route: 'placement'` when the person
 * asked to place, move or turn the piece, which is a plan command, not a part edit (nl-trial 8).
 * `reply` is never shown as is: code writes the summary from the computed proposal.
 */
export const PartModelStep = z
  .object({
    reply: z.string().trim().min(1).max(400),
    ask: z.string().trim().min(1).max(200).nullable(),
    tool_calls: z.array(PartModelToolCall).max(1),
    route: z.enum(['placement']).nullable(),
    flags,
  })
  .strict();
export type PartModelStep = z.infer<typeof PartModelStep>;

const RELAXED_DROP = new Set([
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minItems',
  'maxItems',
]);

/**
 * AHS-P02.7 (doc 18): the schema sent to the model is the zod schema projected without length
 * and range limits, and with `anyOf` for `oneOf`. Zod re-validates every value on the way back,
 * so an out-of-range value is refused there (and asked about), never clamped.
 */
export function relaxedJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(relaxedJsonSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (RELAXED_DROP.has(k)) continue;
    out[k === 'oneOf' ? 'anyOf' : k] = relaxedJsonSchema(v);
  }
  return out;
}

/** The `part_model` `p1` row's schema (seed 120, AHS-P02.7 part B; a test keeps them equal). */
export const PART_MODEL_STEP_JSON_SCHEMA = relaxedJsonSchema(
  z.toJSONSchema(PartModelStep),
) as Record<string, unknown>;

const PART_MODEL_LOWER_KEYS = new Set(['name', 'family', 'param', 'unit', 'route']);

/**
 * AHS-P02.7: enum values lower-cased before a `part_model` step is parsed (doc 18): `Table` and
 * `MM` are read as `table` and `mm`. Only enum-valued keys change; quotes and text keep the
 * person's case. Here (not in `@tatva/design`) so the `@tatva/ai` copy step uses the same one.
 */
export function normalisePartModelStep(raw: unknown): unknown {
  if (Array.isArray(raw)) return raw.map(normalisePartModelStep);
  if (!raw || typeof raw !== 'object') return raw;
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).map(([k, v]) => [
      k,
      PART_MODEL_LOWER_KEYS.has(k) && typeof v === 'string'
        ? v.trim().toLowerCase()
        : normalisePartModelStep(v),
    ]),
  );
}
