import {
  DoorSwing,
  FrontAccess,
  FurnitureCategory,
  MeasurementState,
  RoomCorner,
  RoomShapeV2,
  WallSide,
} from './design';
import {
  PART_LOFT_MAX_SECTIONS,
  PART_PROFILE_IDS,
  PART_SWEEP_MAX_POINTS,
  partProfile,
  profileExtent,
  sweepLegBox,
  sweepLegs,
} from './part-profiles';
import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Plan Studio (PS-1, TATVA-DOCS/32-AI-DESIGN-STUDIO/03 §6, D-PS-03). A whole-home floor plan as
 * one JSON document in integer millimetres with stable ids: the single source of truth for the 2D
 * plan, 3D views, exports, quantities and checks. Walls are stored; rooms are derived from the
 * walls around each room's anchor point (D-PS-04). Every wall length and opening carries its
 * provenance (D-PS-05). The language model never writes this document: the deterministic engine
 * in `@tatva/design` (plan/*) does, from a brief or from typed commands.
 *
 * Versions (DS-006, D-DS-014):
 * - `plan-1` (`PlanSceneV1`): PS-1's single-level document. Kept for reading only: device drafts,
 *   plan files and stored versions written before DS-006 are `plan-1`, and `PlanSceneV1` accepts
 *   exactly what PS-1's `PlanScene` accepted.
 * - `plan-2` (`PlanScene`): the current document. It adds levels (each node and room names one;
 *   the underlay moves onto a level), stairs, voids, columns, furniture placements, annotations,
 *   dimensions, layers, a north reference with its source, the display unit preference, wall kinds
 *   `partition` and `glass`, room finishes and plot outline fields.
 * - `PlanSceneAny` reads either. The upgrade rule: everything that reads a stored or saved plan
 *   parses `PlanSceneAny` and calls `upgradePlan` (`@tatva/design`, plan/upgrade.ts), which is
 *   pure and lossless; everything that writes writes `plan-2`. `downgradePlan` gives back the
 *   `plan-1` for any plan that uses no `plan-2` part. Stored versions are never rewritten.
 * This file only parses; every rule that changes a plan lives in the engine.
 */

const mm = z.number().int();
const coord = mm.min(-200_000).max(200_000);
const isoInstant = z.iso.datetime({ offset: false });

export const PlanId = z.string().regex(/^[a-z0-9_-]{1,40}$/);
export type PlanId = z.infer<typeof PlanId>;

/** Where a length came from (spec §6). `site_verified` is set only through a named review. */
export const PlanSource = z.enum([
  'user',
  'ai_estimate',
  'extracted',
  'calibrated',
  'sensor',
  'site_verified',
]);
export type PlanSource = z.infer<typeof PlanSource>;

export const Provenance = z
  .object({
    source: PlanSource,
    /** 0 to 1, only for `extracted` (the wall finder's confidence) and `ai_estimate`. */
    confidence: z.number().min(0).max(1).nullable(),
    uncertainty_mm: mm.min(0).max(5_000),
    note: z.string().max(200).nullable(),
  })
  .strict();
export type Provenance = z.infer<typeof Provenance>;

export const PlanLength = z
  .object({ value_mm: mm.min(1).max(200_000), provenance: Provenance })
  .strict();
export type PlanLength = z.infer<typeof PlanLength>;

export const PlanNodeV1 = z.object({ id: PlanId, x_mm: coord, y_mm: coord }).strict();
export type PlanNodeV1 = z.infer<typeof PlanNodeV1>;

/** `plan-2`: every node names its level; a wall's level is its nodes' level. */
export const PlanNode = z
  .object({ id: PlanId, level_id: PlanId, x_mm: coord, y_mm: coord })
  .strict();
export type PlanNode = z.infer<typeof PlanNode>;

export const WallKindV1 = z.enum(['exterior', 'interior']);
export type WallKindV1 = z.infer<typeof WallKindV1>;

/** `plan-2` wall kinds (DS-006 sub-task 21, for DS-014): `exterior` and `interior` keep their
 * `plan-1` meaning; `partition` is a light non-masonry divider and `glass` a glazed wall. */
export const WallKind = z.enum(['exterior', 'interior', 'partition', 'glass']);
export type WallKind = z.infer<typeof WallKind>;

const planWallShape = {
  id: PlanId,
  a: PlanId,
  b: PlanId,
  thickness_mm: mm.min(50).max(1_000),
  kind: WallKind,
  /** The provenance of this wall's length; the length itself is the distance between nodes. */
  length: Provenance,
};

export const PlanWallV1 = z.object({ ...planWallShape, kind: WallKindV1 }).strict();
export type PlanWallV1 = z.infer<typeof PlanWallV1>;

export const PlanWall = z.object(planWallShape).strict();
export type PlanWall = z.infer<typeof PlanWall>;

export const PlanOpeningKind = z.enum(['door', 'window', 'opening']);
export type PlanOpeningKind = z.infer<typeof PlanOpeningKind>;

export const PlanSwing = z.enum(['left', 'right', 'sliding', 'none']);
export type PlanSwing = z.infer<typeof PlanSwing>;

export const PlanOpening = z
  .object({
    id: PlanId,
    wall_id: PlanId,
    kind: PlanOpeningKind,
    /** From the wall's start node (a) to the opening's centre. */
    offset_mm: mm.min(0).max(200_000),
    width_mm: mm.min(300).max(6_000),
    height_mm: mm.min(300).max(4_000),
    sill_mm: mm.min(0).max(3_000),
    swing: PlanSwing,
    /** Which side of the wall a hinged door opens into: 1 is left of a to b, -1 right. */
    side: z.union([z.literal(1), z.literal(-1)]),
    provenance: Provenance,
  })
  .strict();
export type PlanOpening = z.infer<typeof PlanOpening>;

const planPoint = z.object({ x_mm: coord, y_mm: coord }).strict();

export const PlanRoomV1 = z
  .object({
    id: PlanId,
    name: z.string().trim().min(1).max(40),
    type: RoomType,
    anchor: planPoint,
  })
  .strict();
export type PlanRoomV1 = z.infer<typeof PlanRoomV1>;

/** Material ids for one room, each overriding the plan's `style` when set (DS-033, DS-050). */
export const PlanRoomFinishes = z
  .object({
    floor: z.string().max(40).nullable(),
    wall: z.string().max(40).nullable(),
    ceiling: z.string().max(40).nullable(),
  })
  .strict();
export type PlanRoomFinishes = z.infer<typeof PlanRoomFinishes>;

/**
 * Scenario 2 W2.08 (AD-S2-05): a wall face of a room, `<wallId>:<piece>` (`piece` counts that
 * wall's faces round the room from 0). The surface reference is `room:<roomId>:wall:<faceRef>`.
 */
export const PlanFaceRef = z.string().regex(/^[a-z0-9_-]{1,40}:\d{1,2}$/, 'face_ref');
/** A dado band from the floor up to `height_mm` in its own finish (above 0, below the clear height). */
export const PlanRoomDado = z
  .object({ height_mm: z.number().int().min(1).max(6_000), finish: z.string().max(40) })
  .strict();
export type PlanRoomDado = z.infer<typeof PlanRoomDado>;

/**
 * Scenario 2 W2.07: a cove or a drop in a room's ceiling, kept inside the room so deleting the room
 * removes it. A cove is a lowered band `offset_mm` wide round the walls with a light trough along its
 * inner edge; a drop is a lowered panel set `offset_mm` in from the walls. Both hang `depth_mm` below
 * the room's ceiling. Lighting points are not modelled.
 */
export const PlanCeilingFeature = z
  .object({
    id: PlanId,
    kind: z.enum(['cove', 'drop']),
    offset_mm: z.number().int().min(50).max(3_000),
    depth_mm: z.number().int().min(25).max(1_500),
    finish: z.string().max(40).nullable(),
  })
  .strict();
export type PlanCeilingFeature = z.infer<typeof PlanCeilingFeature>;
export const CEILING_FEATURES_MAX = 4;

export const PlanRoom = z
  .object({
    id: PlanId,
    level_id: PlanId,
    name: z.string().trim().min(1).max(40),
    type: RoomType,
    anchor: planPoint,
    finishes: PlanRoomFinishes.nullable(),
    /** G-22 (0.154.0): this room's own ceiling height; absent means the level's or plan's clear height. */
    ceiling_height_mm: mm.min(2_100).max(6_000).optional(),
    /** Scenario 2 W2.08: a finish for one wall face, over the room's wall finish (a feature wall). */
    face_finishes: z.record(PlanFaceRef, z.string().max(40)).optional(),
    /** Scenario 2 W2.08: a dado band on every wall face of the room. */
    dado: PlanRoomDado.optional(),
    /** Scenario 2 W2.07: coves and drops in this room's ceiling. */
    ceiling_features: z.array(PlanCeilingFeature).max(CEILING_FEATURES_MAX).optional(),
  })
  .strict();
export type PlanRoom = z.infer<typeof PlanRoom>;

export const Facing = z.enum(['north', 'east', 'south', 'west']);

/**
 * BF-191 (0.75.0): a Vastu rule id. The DS-051 preference ids `PL-VASTU-nn` (still read; the
 * engine maps PL-VASTU-01 to 03 onto VR-ROOM-05, 02 and 07) and the BF-190 ids `VR-<code>-<nn>`
 * (D-BF-1900).
 */
export const VastuRuleId = z
  .string()
  .regex(/^(?:PL-VASTU-\d{2}|VR-(?:SITE|ENT|ROOM|INT|WATER|STAIR|OPEN)-\d{2})$/);
export type VastuRuleId = z.infer<typeof VastuRuleId>;
export type Facing = z.infer<typeof Facing>;

/** DS-051 (contracts version set at merge): `row_house` and `villa` added (D-DS-240). Older
 * briefs with `apartment` or `independent_house` read unchanged. */
export const HOME_KIND_MESSAGE =
  'Choose an apartment, an independent house, a row house or a villa.';
export const HomeKind = z.enum(['apartment', 'independent_house', 'row_house', 'villa'], {
  message: HOME_KIND_MESSAGE,
});
export type HomeKind = z.infer<typeof HomeKind>;

export const BudgetBand = z.enum(['unknown', 'essential', 'comfort', 'premium', 'luxury']);
export type BudgetBand = z.infer<typeof BudgetBand>;

export const PlanPriority = z.enum([
  'elders',
  'children',
  'work_from_home',
  'storage',
  'large_living',
  'large_bedrooms',
]);
export type PlanPriority = z.infer<typeof PlanPriority>;

/** The extras a brief may ask for (PS-1). */
export const PlanExtra = z.enum(['pooja', 'study', 'utility', 'store', 'balcony', 'foyer']);
export type PlanExtra = z.infer<typeof PlanExtra>;

/** DS-021 (0.64.0): the most floors the generator lays out (D-DS-176). */
export const PLAN_MAX_FLOORS = 3;
/** DS-021: the refusal for more floors, word for word (contract message and engine). */
export const PLAN_FLOOR_LIMIT_MESSAGE = 'Tatva lays out up to three floors.';
/** DS-021: a duplex's kitchen rule, word for word. */
export const PLAN_DUPLEX_KITCHEN_MESSAGE = 'A duplex needs one kitchen.';

/** BF-044 (0.80.0): the most cars a car porch holds (side by side). */
export const PLAN_MAX_PARKING_CARS = 2;
/** BF-044: the refusals for attached bathrooms and parking, word for word. */
export const PLAN_ATTACHED_OVER_BATHS_MESSAGE =
  'Attached bathrooms cannot be more than the bathrooms you asked for';
export const PLAN_ATTACHED_OVER_BEDROOMS_MESSAGE =
  'Attached bathrooms cannot be more than the bedrooms';
export const PLAN_PARKING_GROUND_ONLY_MESSAGE = 'Parking can only be on the ground floor';

/** DS-021: a floor's kitchen; `none` for a floor without one (an upper floor of a duplex). */
export const PlanFloorKitchen = z.enum(['closed', 'open', 'none']);
export type PlanFloorKitchen = z.infer<typeof PlanFloorKitchen>;

/**
 * DS-021 (0.64.0): what one floor holds. A floor with a kitchen also gets a living room and a
 * dining area. `living` (optional) asks for a living room on a floor without a kitchen (a family
 * lounge); a floor with a kitchen always keeps its living room, so `false` there is refused.
 * `label` is a name for the floor's home, for example "Parents".
 */
export const PlanFloorBrief = z
  .object({
    bedrooms: z.number().int().min(0).max(4),
    bathrooms: z.number().int().min(0).max(4),
    kitchen: PlanFloorKitchen,
    extras: z.array(PlanExtra).max(6),
    living: z.boolean().optional(),
    label: z.string().trim().min(1).max(40).optional(),
    /** BF-044 (0.80.0, additive): cars to park in a car porch; only the ground floor may hold it
     * (refined on `PlanBrief`). Absent: no porch. */
    parking_cars: z.number().int().min(0).max(PLAN_MAX_PARKING_CARS).optional(),
    /** BF-044 (0.80.0, additive): how many of this floor's bathrooms are attached to bedrooms.
     * Absent: the generator's fixed rule. At most the floor's bathrooms and bedrooms. */
    attached_baths: z.number().int().min(0).max(4).optional(),
  })
  .strict();
export type PlanFloorBrief = z.infer<typeof PlanFloorBrief>;

/** DS-021: where the stair may go: inside the main walls, outside them (its own stair hall with
 * an outside door, inside the plot's buildable area), or either. */
export const PlanStairChoice = z.enum(['internal', 'external', 'either']);
export type PlanStairChoice = z.infer<typeof PlanStairChoice>;

/** DS-021: one floor; a G+1 or G+2 (each floor may be its own home); or a duplex (one home over
 * two floors with one kitchen and an internal stair). Definitions: D-DS-175. */
export const PlanHomeLayout = z.enum(['single', 'g_plus', 'duplex']);
export type PlanHomeLayout = z.infer<typeof PlanHomeLayout>;

/**
 * The structured brief (spec §3.1, §8): what the generator reads. Never a free prompt.
 *
 * DS-021 (0.64.0), additive: `floors` (1 to 3 per-floor programmes, ground floor first), `stair`
 * and `kind`. A brief without `floors` keeps its PS-1 meaning exactly. With two or more floors the
 * generator reads the floors, and the top-level `bedrooms`, `bathrooms`, `kitchen` and `extras`
 * are a summary for names and lists (the wizard writes the home's totals, capped at the PS-1
 * limits); the generator ignores them.
 */
export const PlanBrief = z
  .object({
    home: HomeKind,
    plot_width_mm: mm.min(3_000).max(60_000),
    plot_depth_mm: mm.min(3_000).max(60_000),
    /** Null: the person does not know. Never guessed (D-PS-12). */
    facing: Facing.nullable(),
    bedrooms: z.number().int().min(1).max(4),
    bathrooms: z.number().int().min(1).max(4),
    kitchen: z.enum(['closed', 'open']),
    extras: z.array(PlanExtra).max(6),
    priorities: z.array(PlanPriority).max(6),
    vastu: z.boolean(),
    /**
     * DS-051 (additive, D-DS-241): which Vastu preferences are switched on, by id
     * (`PL-VASTU-nn`). Absent: every preference in the default set. Read only when `vastu` is
     * true and the facing is set. An id the engine does not know is ignored. BF-191 (0.75.0,
     * additive): also the Vastu engine v2 ids `VR-<code>-<nn>` (`VastuRuleId`).
     */
    vastu_preferences: z.array(VastuRuleId).max(20).optional(),
    /**
     * BF-192 (0.83.0, additive): how strongly Vastu shapes generation when `vastu` is true.
     * `follow` (absent means follow) makes it a weighted goal with Vastu-led seeds; `practical`
     * gives it a smaller weight. Read only when `vastu` is true. Hard rules always come first.
     */
    vastu_mode: z.enum(['follow', 'practical']).optional(),
    budget: BudgetBand,
    floors: z
      .array(PlanFloorBrief)
      .min(1)
      .max(PLAN_MAX_FLOORS, { message: PLAN_FLOOR_LIMIT_MESSAGE })
      .optional(),
    stair: PlanStairChoice.optional(),
    kind: PlanHomeLayout.optional(),
    /** BF-044 (0.80.0, additive): cars to park in a car porch on the road side (0 to 2). Absent
     * or 0: no porch, today's behaviour exactly. With floors, the porch is on the ground floor. */
    parking_cars: z.number().int().min(0).max(PLAN_MAX_PARKING_CARS).optional(),
    /** BF-044 (0.80.0, additive): how many bathrooms are attached to bedrooms (master first,
     * then the elders' bedroom, then in order); the rest are common. Absent: the generator's
     * fixed rule. At most `bathrooms` and at most `bedrooms`. */
    attached_baths: z.number().int().min(0).max(4).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    const floors = b.floors;
    // BF-044: attached bathrooms within the bathrooms and bedrooms; parking on the ground only.
    if (b.attached_baths !== undefined) {
      if (b.attached_baths > b.bathrooms)
        issue(PLAN_ATTACHED_OVER_BATHS_MESSAGE, ['attached_baths']);
      if (b.attached_baths > b.bedrooms)
        issue(PLAN_ATTACHED_OVER_BEDROOMS_MESSAGE, ['attached_baths']);
    }
    floors?.forEach((f, i) => {
      if (f.attached_baths !== undefined) {
        if (f.attached_baths > f.bathrooms)
          issue(PLAN_ATTACHED_OVER_BATHS_MESSAGE, ['floors', i, 'attached_baths']);
        if (f.attached_baths > f.bedrooms)
          issue(PLAN_ATTACHED_OVER_BEDROOMS_MESSAGE, ['floors', i, 'attached_baths']);
      }
      if (i > 0 && (f.parking_cars ?? 0) > 0)
        issue(PLAN_PARKING_GROUND_ONLY_MESSAGE, ['floors', i, 'parking_cars']);
    });
    if (!floors) {
      if (b.kind && b.kind !== 'single') issue('A G+1 or a duplex needs its floors', ['floors']);
      if (b.stair) issue('A stair needs two or more floors', ['stair']);
      return;
    }
    const kind = b.kind ?? (floors.length === 1 ? 'single' : 'g_plus');
    const kitchens = floors.filter((f) => f.kitchen !== 'none').length;
    floors.forEach((f, i) => {
      if (f.kitchen !== 'none' && f.living === false)
        issue('A floor with a kitchen keeps its living room', ['floors', i, 'living']);
    });
    if (kind === 'single') {
      if (floors.length !== 1) issue('One floor means exactly one floor', ['floors']);
      if (b.stair) issue('A stair needs two or more floors', ['stair']);
      const f = floors[0]!;
      if (f.kitchen === 'none') issue('The home needs a kitchen', ['floors', 0, 'kitchen']);
      if (f.bedrooms < 1) issue('The home needs a bedroom', ['floors', 0, 'bedrooms']);
      if (f.bathrooms < 1) issue('The home needs a bathroom', ['floors', 0, 'bathrooms']);
      return;
    }
    if (floors.length < 2) issue('A G+1 or a duplex needs two or more floors', ['floors']);
    if (kind === 'duplex') {
      if (floors.length !== 2) issue('A duplex has exactly two floors', ['floors']);
      if (kitchens !== 1) issue(PLAN_DUPLEX_KITCHEN_MESSAGE, ['floors']);
      if (b.stair === 'external') issue('A duplex has an internal stair', ['stair']);
    } else if (floors[0]!.kitchen === 'none') {
      issue('The ground floor needs a kitchen', ['floors', 0, 'kitchen']);
    }
    if (!floors.some((f) => f.bedrooms > 0)) issue('The home needs a bedroom', ['floors']);
    if (!floors.some((f) => f.bathrooms > 0)) issue('The home needs a bathroom', ['floors']);
  });
export type PlanBrief = z.infer<typeof PlanBrief>;

const planUnderlayShape = {
  file_name: z.string().max(200),
  width_px: z.number().int().min(1).max(20_000),
  height_px: z.number().int().min(1).max(20_000),
  mm_per_px: z.number().positive().max(10_000),
  calibrated: z.boolean(),
  opacity: z.number().min(0).max(1),
};

export const PlanUnderlayV1 = z.object(planUnderlayShape).strict();
export type PlanUnderlayV1 = z.infer<typeof PlanUnderlayV1>;

/** `plan-2` underlay, held per level. `source_id` and `page` (DS-012: the stored upload and the
 * page of a PDF) are optional; absent or null means not known. */
export const PlanUnderlay = z
  .object({
    ...planUnderlayShape,
    source_id: PlanId.nullable().optional(),
    page: z.number().int().min(1).max(999).nullable().optional(),
  })
  .strict();
export type PlanUnderlay = z.infer<typeof PlanUnderlay>;

export const ReviewStep = z.enum([
  'professionally_reviewed',
  'site_verified',
  'execution_approved',
]);
export type ReviewStep = z.infer<typeof ReviewStep>;

export const PlanReview = z
  .object({
    step: ReviewStep,
    by_user_id: z.uuid().nullable(),
    by_name: z.string().max(80),
    at: isoInstant,
    /** The version the review was made on; it lapses when the plan changes afterwards. */
    version: z.number().int().min(1),
    note: z.string().max(300).nullable(),
  })
  .strict();
export type PlanReview = z.infer<typeof PlanReview>;

export const PLAN_SCHEMA_V1 = 'plan-1';
export const PLAN_SCHEMA = 'plan-2';

/** `plan-1` limits (PS-1). In `plan-2` they are the per-level limits. */
export const PlanLimitsV1 = { walls: 400, nodes: 800, openings: 200, rooms: 100 } as const;
export const PlanLevelLimits = PlanLimitsV1;

/**
 * `plan-2` per-plan limits (DS-006 sub-task 11, D-DS-018, PROPOSED). Tatva estimates sized for a
 * G+2 home with a terrace (three to four storeys at the `plan-1` limits each, plus room for later
 * parts); not taken from any code or measured home. Each level also keeps `PlanLevelLimits`.
 */
export const PlanLimits = {
  levels: 6,
  nodes: 2_400,
  walls: 1_200,
  openings: 600,
  rooms: 300,
  columns: 300,
  stairs: 12,
  voids: 24,
  furniture: 600,
  annotations: 300,
  dimensions: 600,
  layers: 32,
  /** Scenario 2 W2.05/W2.06: section lines per plan (a Tatva assumption: enough for a home set). */
  section_lines: 12,
  /** Scenario 2 W3.03: cabinet runs per plan and modules per run (Tatva assumptions: a large
   * kitchen and utility have under ten runs; 40 modules is a 12 m run of 300 mm units). */
  cabinet_runs: 24,
  cabinet_modules: 40,
  /** Scenario 2 W3.05: wall panel designs per plan (a Tatva assumption: a few feature walls a floor). */
  panel_designs: 48,
} as const;

/** BF-043 (0.77.0): which layout generator made a plan and its version (`v2-mf` is generator
 * v2's path for two or three floors). Rule based, never a model name. The server stamps it on
 * generation and never takes one from a client. */
export const PlanGeneratorStamp = z
  .object({
    engine: z.enum(['v1', 'v2', 'v2-mf']),
    version: z
      .string()
      .regex(/^\d+\.\d+\.\d+$/)
      .max(20),
  })
  .strict();
export type PlanGeneratorStamp = z.infer<typeof PlanGeneratorStamp>;

const planOrigin = z
  .object({
    kind: z.enum(['generated', 'uploaded', 'blank']),
    variant: z.string().max(40).nullable(),
    seed: z.number().int().nullable(),
    /** True once a person changed a generated plan (status ladder, spec §7.2). */
    edited: z.boolean(),
    /** BF-043 (0.77.0, additive): the generator stamp; absent on older plans. */
    generator: PlanGeneratorStamp.optional(),
  })
  .strict();

/** Floor and wall styles for 3D; never coordinates (spec §8.4). */
const planStyle = z.object({ floor: z.string().max(40), wall: z.string().max(40) }).strict();

/** PS-1's document, kept for reading (DS-006). Accepts exactly what PS-1's `PlanScene` did. */
export const PlanSceneV1 = z
  .object({
    schema: z.literal(PLAN_SCHEMA_V1),
    units: z.literal('mm'),
    name: z.string().trim().min(1).max(80),
    plot: z.object({ width: PlanLength, depth: PlanLength }).strict().nullable(),
    facing: Facing.nullable(),
    wall_height: PlanLength,
    nodes: z.array(PlanNodeV1).max(PlanLimitsV1.nodes),
    walls: z.array(PlanWallV1).max(PlanLimitsV1.walls),
    openings: z.array(PlanOpening).max(PlanLimitsV1.openings),
    rooms: z.array(PlanRoomV1).max(PlanLimitsV1.rooms),
    underlay: PlanUnderlayV1.nullable(),
    brief: PlanBrief.nullable(),
    origin: planOrigin,
    style: planStyle,
    reviews: z.array(PlanReview).max(20),
  })
  .strict()
  .superRefine((plan, ctx) => {
    const ids = new Set<string>();
    const nodeIds = new Set(plan.nodes.map((n) => n.id));
    const wallIds = new Set(plan.walls.map((w) => w.id));
    for (const item of [...plan.nodes, ...plan.walls, ...plan.openings, ...plan.rooms]) {
      if (ids.has(item.id)) ctx.addIssue({ code: 'custom', message: `Duplicate id ${item.id}` });
      ids.add(item.id);
    }
    for (const w of plan.walls) {
      if (!nodeIds.has(w.a) || !nodeIds.has(w.b) || w.a === w.b) {
        ctx.addIssue({ code: 'custom', message: `Wall ${w.id} needs two different nodes` });
      }
    }
    for (const o of plan.openings) {
      if (!wallIds.has(o.wall_id)) {
        ctx.addIssue({ code: 'custom', message: `Opening ${o.id} is on a missing wall` });
      }
    }
  });
export type PlanSceneV1 = z.infer<typeof PlanSceneV1>;

// ---------------------------------------------------------------------------------------------
// plan-2 parts (DS-006). Each later prompt that gives a part its tools and checks is named.

/** The project's unit preference: what is shown first. Storage stays millimetres. */
export const PlanDisplayUnits = z.enum(['metric', 'imperial', 'both']);
export type PlanDisplayUnits = z.infer<typeof PlanDisplayUnits>;

/**
 * Who set the north reference. There is no AI source: AI never sets orientation. `drawing` is a
 * north arrow read from an uploaded plan and confirmed by the person; `site_verified` is set only
 * through a named site review (the server downgrades a client's claim to `user`).
 */
export const PlanNorthSource = z.enum(['user', 'drawing', 'site_verified']);
export type PlanNorthSource = z.infer<typeof PlanNorthSource>;

/** True north (DS-018). Stored only when a person sets it; otherwise it is derived from `facing`
 * when read (`planNorth` in the engine, D-DS-015). */
export const PlanNorth = z
  .object({
    /** Clockwise from the top of the sheet to true north, in degrees. */
    bearing_deg: z.number().min(0).lt(360),
    source: PlanNorthSource,
    note: z.string().max(200).nullable(),
  })
  .strict();
export type PlanNorth = z.infer<typeof PlanNorth>;

/** Where the plot meets a road, as sides of the sheet (DS-018). */
export const PlanSheetSide = z.enum(['top', 'right', 'bottom', 'left']);
export type PlanSheetSide = z.infer<typeof PlanSheetSide>;

export const PlanPlot = z
  .object({
    width: PlanLength,
    depth: PlanLength,
    /** The plot boundary when it is not the width by depth rectangle (DS-018); null: rectangle. */
    outline: z.array(planPoint).min(3).max(64).nullable(),
    road_sides: z.array(PlanSheetSide).max(4),
    /** The local building rule set the plot is checked against (DS-018); null: none chosen. */
    rule_set_id: z
      .string()
      .regex(/^[a-z0-9_.-]{1,60}$/)
      .nullable(),
  })
  .strict()
  .superRefine((plot, ctx) => {
    if (new Set(plot.road_sides).size !== plot.road_sides.length)
      ctx.addIssue({ code: 'custom', message: 'Road sides repeat', path: ['road_sides'] });
  });
export type PlanPlot = z.infer<typeof PlanPlot>;

// ---------------------------------------------------------------------------------------------
// The plot site (DS-018, contracts 0.62.0, D-DS-145). Additive: `PlanScene.site` is optional, so
// every `plan-2` document written before 0.62.0 parses and saves unchanged. The PS-1 `plot`
// rectangle (and its unused `outline`, `road_sides` and `rule_set_id` fields from DS-006) stays
// for plans without a site; `siteFromPlot` in the engine turns a rectangle into a site only when
// the person confirms. True north is the plan's `north` (DS-006); the site never stores its own.

/** Up to 12 corners (Tatva limit, labelled, D-DS-145). */
export const PLAN_SITE_MAX_VERTICES = 12;
/** Bounds on the numbers a person types for "your numbers" rule sets (Tatva bounds, labelled,
 * D-DS-149): setbacks 0 to 50 m, coverage 0 to 100 per cent, FAR 0 to 10, height up to 100 m,
 * floors 1 to 20, road width 1 to 100 m. */
export const PlanSiteBounds = {
  setback_mm: [0, 50_000],
  coverage_pct: [0, 100],
  far: [0, 10],
  height_mm: [1_000, 100_000],
  floors: [1, 20],
  road_width_mm: [1_000, 100_000],
  edge_mm: 100,
} as const;

/** How an edge is treated for setbacks: front (on a road), rear (opposite the main road) or side. */
export const PlanSiteEdgeClass = z.enum(['front', 'rear', 'side']);
export type PlanSiteEdgeClass = z.infer<typeof PlanSiteEdgeClass>;

/** Edge i runs from corner i to corner i + 1 (the last back to the first). */
export const PlanSiteEdge = z
  .object({
    /** Where the edge's length came from (typed: `user`; surveyed later: `sensor`). */
    length: Provenance,
    /** The person's choice of class; null: worked out by the engine (`auto`). */
    class_override: PlanSiteEdgeClass.nullable(),
  })
  .strict();
export type PlanSiteEdge = z.infer<typeof PlanSiteEdge>;

const siteEdgeIndex = z
  .number()
  .int()
  .min(0)
  .max(PLAN_SITE_MAX_VERTICES - 1);

export const PlanRoadEdge = z
  .object({
    edge_index: siteEdgeIndex,
    road_width_mm: z
      .object({
        value_mm: mm.min(PlanSiteBounds.road_width_mm[0]).max(PlanSiteBounds.road_width_mm[1]),
        provenance: Provenance,
      })
      .strict(),
  })
  .strict();
export type PlanRoadEdge = z.infer<typeof PlanRoadEdge>;

const setbackMm = mm.min(PlanSiteBounds.setback_mm[0]).max(PlanSiteBounds.setback_mm[1]);
const siteSetbacks = z.object({ front: setbackMm, rear: setbackMm, side: setbackMm }).strict();

/**
 * The rules a plot is screened against (D-DS-147):
 * - `city`: a verified city rule set shipped in the engine, by id and version. None exists yet
 *   (SD-03 is not decided); the engine says so and skips the checks.
 * - `national`: the national guidance layer (Model Building Bye-Laws 2016) for coverage, FAR and
 *   height by plot area, with setbacks the person types (no national setback row is verified).
 * - `custom`: every number typed by the person ("your numbers"); null means no limit given.
 */
export const PlanSiteRuleSet = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('city'),
      id: z.string().regex(/^[a-z0-9_.-]{1,60}$/),
      version: z.string().regex(/^[a-z0-9_.-]{1,60}$/),
    })
    .strict(),
  z
    .object({
      kind: z.literal('national'),
      id: z.string().regex(/^[a-z0-9_.-]{1,60}$/),
      version: z.string().regex(/^[a-z0-9_.-]{1,60}$/),
      setbacks_mm: siteSetbacks,
    })
    .strict(),
  z
    .object({
      kind: z.literal('custom'),
      setbacks_mm: siteSetbacks,
      ground_coverage_pct: z
        .number()
        .min(PlanSiteBounds.coverage_pct[0])
        .max(PlanSiteBounds.coverage_pct[1])
        .nullable(),
      far: z.number().min(PlanSiteBounds.far[0]).max(PlanSiteBounds.far[1]).nullable(),
      max_height_mm: mm
        .min(PlanSiteBounds.height_mm[0])
        .max(PlanSiteBounds.height_mm[1])
        .nullable(),
      max_floors: z
        .number()
        .int()
        .min(PlanSiteBounds.floors[0])
        .max(PlanSiteBounds.floors[1])
        .nullable(),
    })
    .strict(),
]);
export type PlanSiteRuleSet = z.infer<typeof PlanSiteRuleSet>;

type XY = { x_mm: number; y_mm: number };
const cross3 = (a: XY, b: XY, c: XY) =>
  (b.x_mm - a.x_mm) * (c.y_mm - a.y_mm) - (b.y_mm - a.y_mm) * (c.x_mm - a.x_mm);
const onSeg = (a: XY, b: XY, p: XY) =>
  Math.min(a.x_mm, b.x_mm) <= p.x_mm &&
  p.x_mm <= Math.max(a.x_mm, b.x_mm) &&
  Math.min(a.y_mm, b.y_mm) <= p.y_mm &&
  p.y_mm <= Math.max(a.y_mm, b.y_mm);
function segmentsTouch(a: XY, b: XY, c: XY, d: XY): boolean {
  const d1 = cross3(c, d, a);
  const d2 = cross3(c, d, b);
  const d3 = cross3(a, b, c);
  const d4 = cross3(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
    return true;
  return (
    (d1 === 0 && onSeg(c, d, a)) ||
    (d2 === 0 && onSeg(c, d, b)) ||
    (d3 === 0 && onSeg(a, b, c)) ||
    (d4 === 0 && onSeg(a, b, d))
  );
}

/** Twice the signed (shoelace) area of a ring in plan numbers. */
export function ringArea2(ring: readonly XY[]): number {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    s += a.x_mm * b.y_mm - b.x_mm * a.y_mm;
  }
  return s;
}

/** True when no two non-neighbouring edges of the ring touch and no corner repeats. */
export function isSimpleRing(ring: readonly XY[]): boolean {
  const n = ring.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (adjacent) continue;
      if (segmentsTouch(ring[i]!, ring[(i + 1) % n]!, ring[j]!, ring[(j + 1) % n]!)) return false;
    }
  return true;
}

/**
 * The plot site (DS-018). `plot` is a closed simple polygon of 3 to 12 corners in integer mm, in
 * the plan's own numbers (x right, y down the sheet), stored with a positive shoelace area
 * ("anticlockwise" in the plan's x and y numbers, which looks clockwise on screen because y runs
 * down; D-DS-145). `edges[i]` describes the edge from corner i to corner i + 1.
 */
export const PlanSite = z
  .object({
    plot: z.array(planPoint).min(3).max(PLAN_SITE_MAX_VERTICES),
    edges: z.array(PlanSiteEdge).min(3).max(PLAN_SITE_MAX_VERTICES),
    /** Zero roads is allowed; the screen and PL-SITE-05 say so. */
    road_edges: z.array(PlanRoadEdge).max(PLAN_SITE_MAX_VERTICES),
    /** The edge with the main entrance; null: not set. */
    entrance_edge: siteEdgeIndex.nullable(),
    rule_set: PlanSiteRuleSet.nullable(),
  })
  .strict()
  .superRefine((site, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    const n = site.plot.length;
    if (site.edges.length !== n) issue('The plot needs one edge entry per corner', ['edges']);
    for (let i = 0; i < n; i++) {
      const a = site.plot[i]!;
      const b = site.plot[(i + 1) % n]!;
      if (Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm) < PlanSiteBounds.edge_mm)
        issue(`Plot edge ${i + 1} is shorter than ${PlanSiteBounds.edge_mm} mm`, ['plot', i]);
    }
    if (!isSimpleRing(site.plot)) issue('The plot outline crosses itself', ['plot']);
    else if (ringArea2(site.plot) <= 0)
      issue('The plot corners must run with a positive area (anticlockwise in plan numbers)', [
        'plot',
      ]);
    const seen = new Set<number>();
    site.road_edges.forEach((r, i) => {
      if (r.edge_index >= n) issue(`Road ${i + 1} is on a missing edge`, ['road_edges', i]);
      if (seen.has(r.edge_index)) issue('A road edge repeats', ['road_edges', i]);
      seen.add(r.edge_index);
    });
    if (site.entrance_edge !== null && site.entrance_edge >= n)
      issue('The entrance is on a missing edge', ['entrance_edge']);
  });
export type PlanSite = z.infer<typeof PlanSite>;

/** A height that may be at or below the datum. Provenance is null only for 0, the datum itself,
 * which is not a measurement. */
export const PlanSignedLength = z
  .object({ value_mm: mm.min(-20_000).max(200_000), provenance: Provenance.nullable() })
  .strict()
  .superRefine((v, ctx) => {
    if (v.provenance === null && v.value_mm !== 0)
      ctx.addIssue({
        code: 'custom',
        message: 'A level above or below the datum needs provenance',
        path: ['provenance'],
      });
  });
export type PlanSignedLength = z.infer<typeof PlanSignedLength>;

/** One floor of the home (DS-015, DS-021). */
export const PlanLevel = z
  .object({
    id: PlanId,
    name: z.string().trim().min(1).max(40),
    /** Stacking order: 0 is the ground floor, negative below it. */
    order: z.number().int().min(-3).max(20),
    /** Finished floor level above the datum. */
    elevation: PlanSignedLength,
    /** Clear height for this level; null: the plan's `wall_height`. */
    wall_height: PlanLength.nullable(),
    /** Slab thickness under this level; null: not known. */
    slab_mm: mm.min(0).max(1_000).nullable(),
    underlay: PlanUnderlay.nullable(),
  })
  .strict();
export type PlanLevel = z.infer<typeof PlanLevel>;

/** A structural column (DS-006 shape, DS-014 drawing). Drawn only: Tatva never sizes columns or
 * beams; a structural engineer does. */
export const PlanColumn = z
  .object({
    id: PlanId,
    level_id: PlanId,
    /** Centre. */
    x_mm: coord,
    y_mm: coord,
    width_mm: mm.min(100).max(3_000),
    depth_mm: mm.min(100).max(3_000),
    /** DS-014: turn about the centre, degrees anticlockwise on screen (D-DS-105). Optional, read
     * as 0 when absent, so `plan-2` documents written before 0.59.0 parse and save unchanged. */
    rotation_deg: z.number().min(0).lt(360).optional(),
    provenance: Provenance,
  })
  .strict();
export type PlanColumn = z.infer<typeof PlanColumn>;

export const PlanStairKind = z.enum(['straight', 'dog_leg', 'l_turn', 'u_turn', 'spiral']);
export type PlanStairKind = z.infer<typeof PlanStairKind>;

/**
 * A stair between two levels (DS-006 shape; DS-015 geometry, commands and checks in the engine's
 * `plan/stairs.ts`). The riser (100 to 250 mm) and tread (200 to 400 mm) ranges and the riser
 * count (2 to 40) are Tatva ASSUMPTIONS for parsing only; the code values the checks use are cited
 * in the engine (D-DS-133). `riser_mm` is kept equal to the rise between the two levels divided
 * by `risers` by every engine command; `tread_mm` is the going and `run` the total going with its
 * provenance. DS-015 (0.61.0) adds the optional `landing_mm` (landing depth along the first
 * flight, for `l_turn`, `dog_leg` and `u_turn`; null or absent: the stair width) and `turn`
 * (which way the stair turns at its landing; null or absent: right).
 */
export const PlanStair = z
  .object({
    id: PlanId,
    from_level_id: PlanId,
    to_level_id: PlanId,
    kind: PlanStairKind,
    /** The start corner, in the from-level's coordinates. */
    x_mm: coord,
    y_mm: coord,
    rotation_deg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    width: PlanLength,
    run: PlanLength,
    risers: z.number().int().min(2).max(40),
    riser_mm: mm.min(100).max(250),
    tread_mm: mm.min(200).max(400),
    landing_mm: PlanLength.nullable().optional(),
    turn: z.enum(['left', 'right']).nullable().optional(),
  })
  .strict();
export type PlanStair = z.infer<typeof PlanStair>;

export const PlanVoidKind = z.enum(['stair_well', 'double_height', 'shaft', 'courtyard', 'cutout']);
export type PlanVoidKind = z.infer<typeof PlanVoidKind>;

/** An opening in a level's floor (shape only; DS-015). */
export const PlanVoid = z
  .object({
    id: PlanId,
    level_id: PlanId,
    kind: PlanVoidKind,
    outline: z.array(planPoint).min(3).max(64),
    stair_id: PlanId.nullable(),
    provenance: Provenance,
  })
  .strict();
export type PlanVoid = z.infer<typeof PlanVoid>;

/**
 * Where a furniture size came from (D-DS-017). Separate from `PlanSource`, which describes
 * building geometry and feeds the status ladder: a catalogue size is neither a person's entry nor
 * a measurement. No AI source. `site_verified` is server-owned (downgraded to `user` without a
 * matching review).
 */
export const PlanFurnitureSizeSource = z.enum([
  'demo_template',
  'catalogue_listed',
  'user',
  'site_verified',
  /** BF-090 (D-BF-0900): a generic piece at a standard size, cited or labelled an estimate. */
  'generic_standard',
]);
export type PlanFurnitureSizeSource = z.infer<typeof PlanFurnitureSizeSource>;

export const PlanFurnitureSize = z
  .object({
    width_mm: mm.min(10).max(20_000),
    depth_mm: mm.min(10).max(20_000),
    height_mm: mm.min(10).max(20_000),
    source: PlanFurnitureSizeSource,
    note: z.string().max(200).nullable(),
  })
  .strict();
export type PlanFurnitureSize = z.infer<typeof PlanFurnitureSize>;

/** The furniture categories the room designer knows (`FurnitureCategory`). */
export const PLAN_KNOWN_FURNITURE_CATEGORIES: readonly string[] = FurnitureCategory.options;

/**
 * A furniture category (DS-032): an open list owned by the catalogue, so it is a validated
 * lower-case key rather than an enum. Keys outside `PLAN_KNOWN_FURNITURE_CATEGORIES` are kept as
 * given and shown as "Other".
 */
export const PlanFurnitureCategory = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
export type PlanFurnitureCategory = z.infer<typeof PlanFurnitureCategory>;

/**
 * AHS-P02.2 (D-AHS-03): a typed, versioned geometry definition for one furniture piece, kept as an
 * optional field on `PlanFurniture` (no second furniture model). Written only by code (a family
 * generator or a plan command); a Tatva AI proposal carries a family and params, never parts
 * (`PartSpecProposalInput`, `plan-parts.ts`). Cabinet and wardrobe runs keep their own spec in
 * `cabinet_runs` and never carry a part spec. Overall size stays in `PlanFurniture.size`, set from
 * `envelope`; materials stay ids; construction words stay in `furniture_specs`.
 *
 * Local frame: integer mm, origin at the piece's back-left-bottom corner, x width, y depth, z up.
 * Every error message starts with the rule id of the part-spec checks (PS-01 to PS-05, PS-13).
 */
export const PART_SPEC_SCHEMA = 'part-spec-1' as const;
/** Solid parts lie inside 0 to 6,000 mm on each local axis (the furniture resize cap, estimate). */
export const PART_SPEC_MAX_MM = 6_000;
/** Cutters may reach this far outside the solid they cut (overshoot, doc 20 PS-06). */
export const PART_SPEC_CUTTER_OVERSHOOT_MM = 50;
export const PART_SPEC_MAX_PARTS = 120;
/** AHS-P03.1 (PS-13): a root is depth 1; a chain of parents is at most this deep (estimate). */
export const PART_SPEC_MAX_DEPTH = 4;

const psMm = z.number().int({ error: 'PS-01 sizes are whole millimetres' });
const psLen = psMm.min(1, { error: 'PS-05 a part extent must be positive' }).max(PART_SPEC_MAX_MM, {
  error: `PS-05 a part extent must be at most ${PART_SPEC_MAX_MM} mm`,
});
const psAt = psMm
  .min(-PART_SPEC_CUTTER_OVERSHOOT_MM, { error: 'PS-05 a position is outside the local frame' })
  .max(PART_SPEC_MAX_MM + PART_SPEC_CUTTER_OVERSHOOT_MM, {
    error: 'PS-05 a position is outside the local frame',
  });
const psXyz = z.tuple([psAt, psAt, psAt]);
const psSize = z.tuple([psLen, psLen, psLen]);
const psStrict = {
  error: (iss: { code?: string }) =>
    iss.code === 'unrecognized_keys' ? 'PS-01 unknown key' : undefined,
};

/** A part id, stable inside one spec; never added to the plan-wide id set. */
export const PartId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, { error: 'PS-01 part id' });
export type PartId = z.infer<typeof PartId>;

/** Where a part sits: the min corner of its own (turned) box, and a quarter turn about z. */
export const PartFrame = z
  .object(
    {
      at: psXyz,
      rot_z_deg: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    },
    psStrict,
  )
  .strict();
export type PartFrame = z.infer<typeof PartFrame>;

const axis = z.enum(['x', 'y', 'z']);
/**
 * One operation on a part, in the part's own frame (before `frame`). Primitives start at the
 * origin: `box` spans 0..size; `cyl` spans 0..2r across its axis and 0..h along it; `tube` is a
 * swept circle of radius `r` along `path`. `array` repeats everything before it `n` times by
 * `step`. `cut_*` remove material and never count towards a box; `bevel` rounds edges in place.
 * The profile ops (AHS-P09.4) are boxed by `partOpBoxMm`: `sweep` at its path, `loft` about its
 * profiles' own 0, 0, `revolve` from the origin like `cyl`.
 */
export const PartOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('box'), size: psSize }, psStrict).strict(),
  z
    .object(
      {
        op: z.literal('cyl'),
        r: psLen,
        h: psLen,
        axis,
        segments: z.number().int().min(8).max(128),
      },
      psStrict,
    )
    .strict(),
  z
    .object({ op: z.literal('tube'), path: z.array(psXyz).min(2).max(8), r: psLen }, psStrict)
    .strict(),
  z.object({ op: z.literal('cut_box'), at: psXyz, size: psSize }, psStrict).strict(),
  z.object({ op: z.literal('cut_cyl'), at: psXyz, r: psLen, h: psLen, axis }, psStrict).strict(),
  z
    .object(
      {
        op: z.literal('bevel'),
        edges: z.enum(['top_rim', 'vertical', 'all']),
        r: psMm.min(1).max(50),
      },
      psStrict,
    )
    .strict(),
  /**
   * AHS-P09.4 profile ops (optional on `part-spec-1`, so every older spec parses unchanged). The
   * profile is a `profiles@1` id, never coordinates. `sweep` runs an `edge` profile along a path of
   * straight legs (`sweepLegs`, rule PS-17); `loft` joins 2 to 4 convex `section` profiles at
   * heights from 0 up; `revolve` turns a `turning` half-section about the part's z axis. The
   * compiler builds them only where the executor declares the op (PS-16).
   */
  z
    .object(
      {
        op: z.literal('sweep'),
        profile_id: z.enum(PART_PROFILE_IDS),
        path: z.array(psXyz).min(2).max(PART_SWEEP_MAX_POINTS),
      },
      psStrict,
    )
    .strict(),
  z
    .object(
      {
        op: z.literal('loft'),
        profile_ids: z.array(z.enum(PART_PROFILE_IDS)).min(2).max(PART_LOFT_MAX_SECTIONS),
        stations_mm: z.array(psMm.min(0).max(PART_SPEC_MAX_MM)).min(2).max(PART_LOFT_MAX_SECTIONS),
      },
      psStrict,
    )
    .strict(),
  z
    .object(
      {
        op: z.literal('revolve'),
        profile_id: z.enum(PART_PROFILE_IDS),
        axis: z.literal('z'),
        segments: z.union([z.literal(16), z.literal(32), z.literal(64)]),
      },
      psStrict,
    )
    .strict(),
  z
    .object(
      {
        op: z.literal('array'),
        n: z.number().int().min(1).max(64),
        step: z.tuple([psMm, psMm, psMm]),
      },
      psStrict,
    )
    .strict(),
]);
export type PartOp = z.infer<typeof PartOp>;

/** Hardware roles (hinge, slide, dowel, handle, hanging_rod) are visual only. */
export const PartRole = z.enum([
  'top',
  'leg',
  'side',
  'bottom',
  'back',
  'shelf',
  'rail',
  'front',
  'drawer_box',
  'handle',
  'plinth',
  'door',
  'hanging_rod',
  'hinge',
  'slide',
  'dowel',
  'glass',
  'other',
]);
export type PartRole = z.infer<typeof PartRole>;

export const PartSpecPart = z
  .object(
    {
      id: PartId,
      /**
       * AHS-P03.1: the part this one hangs from, or null for a root. Optional, and read as null
       * when absent, so every `part-spec-1` written before it parses and hashes unchanged (the key
       * is omitted, never written as `undefined`). PS-13: it names an earlier part of the same
       * spec, and the chain from a root is at most `PART_SPEC_MAX_DEPTH` parts long.
       */
      parent: PartId.nullable().optional(),
      role: PartRole,
      frame: PartFrame,
      ops: z.array(PartOp).min(1).max(12),
      /** A finish id or W3.01 code text; never a colour and never emitted into a program. */
      finish_id: z.string().trim().min(1).max(80).nullable(),
      board_mm: psMm.min(3).max(60).nullable(),
      grain: z.enum(['length', 'width', 'none']),
    },
    psStrict,
  )
  .strict();
export type PartSpecPart = z.infer<typeof PartSpecPart>;

/** Run cabinets and wardrobes stay in `cabinet_runs`; `free_cabinet` is a free-standing piece. */
export const PartFamily = z.enum([
  'table',
  'desk',
  'chair',
  'shelf_unit',
  'storage',
  'free_cabinet',
]);
export type PartFamily = z.infer<typeof PartFamily>;

/** Generator params: integers (mm, counts) or enum words. Keys reuse `FURNITURE_PARAMETERS`. */
export const PartSpecParams = z
  .record(
    z.string().regex(/^[a-z_]{1,40}$/, { error: 'PS-01 param key' }),
    z.union([z.number().int(), z.string().regex(/^[a-z_0-9]{1,24}$/)]),
  )
  .refine((o) => Object.keys(o).length <= 40, { error: 'PS-01 at most 40 params' });
export type PartSpecParams = z.infer<typeof PartSpecParams>;

type Box3 = { min: [number, number, number]; max: [number, number, number] };

function unionBox(a: Box3 | null, b: Box3): Box3 {
  if (!a) return { min: [...b.min], max: [...b.max] };
  return {
    min: [0, 1, 2].map((i) => Math.min(a.min[i]!, b.min[i]!)) as Box3['min'],
    max: [0, 1, 2].map((i) => Math.max(a.max[i]!, b.max[i]!)) as Box3['max'],
  };
}

/** A solid op's own box in the part's frame (before arrays and `frame`), or null for a cut, a bevel or an array. */
export function partOpBoxMm(op: PartOp): Box3 | null {
  switch (op.op) {
    case 'box':
      return { min: [0, 0, 0], max: [...op.size] };
    case 'cyl': {
      const d = 2 * op.r;
      const max: Box3['max'] = [d, d, d];
      max[{ x: 0, y: 1, z: 2 }[op.axis]] = op.h;
      return { min: [0, 0, 0], max };
    }
    case 'tube': {
      const min = [0, 1, 2].map((i) => Math.min(...op.path.map((p) => p[i]!)) - op.r);
      const max = [0, 1, 2].map((i) => Math.max(...op.path.map((p) => p[i]!)) + op.r);
      return { min: min as Box3['min'], max: max as Box3['max'] };
    }
    case 'sweep': {
      const prof = partProfile(op.profile_id);
      const legs = prof ? sweepLegs(op.path, prof).legs : null;
      if (!prof || !legs) return null;
      let b: Box3 | null = null;
      for (const leg of legs) b = unionBox(b, sweepLegBox(leg, prof));
      return b;
    }
    case 'loft': {
      const profs = op.profile_ids.map((id) => partProfile(id));
      if (profs.some((p) => !p)) return null;
      const ext = profs.map((p) => profileExtent(p!));
      return {
        min: [
          Math.min(...ext.map((e) => e[0])),
          Math.min(...ext.map((e) => e[1])),
          op.stations_mm[0]!,
        ],
        max: [
          Math.max(...ext.map((e) => e[2])),
          Math.max(...ext.map((e) => e[3])),
          op.stations_mm.at(-1)!,
        ],
      };
    }
    case 'revolve': {
      const prof = partProfile(op.profile_id);
      if (!prof) return null;
      const [, v0, r, v1] = profileExtent(prof);
      return { min: [0, 0, v0], max: [2 * r, 2 * r, v1] };
    }
    default:
      return null;
  }
}

/**
 * AHS-P09.4 (PS-17): why a profile op cannot be built, or null. The profile must be of the op's
 * kind, a sweep path must pass `sweepLegs`, and loft stations must start at 0, rise strictly and
 * match the profiles one to one. Checked in the `PartSpec` refinement, so a refused op never
 * reaches the compiler.
 */
export function profileOpIssue(op: PartOp): string | null {
  const kindOf = (id: string) => partProfile(id)?.kind;
  switch (op.op) {
    case 'sweep': {
      if (kindOf(op.profile_id) !== 'edge')
        return `PS-17 sweep needs an edge profile, not ${op.profile_id}`;
      const r = sweepLegs(op.path, partProfile(op.profile_id)!);
      return r.reason === null ? null : `PS-17 sweep path: ${r.reason}`;
    }
    case 'loft': {
      const bad = op.profile_ids.find((id) => kindOf(id) !== 'section');
      if (bad) return `PS-17 loft needs section profiles, not ${bad}`;
      if (op.stations_mm.length !== op.profile_ids.length)
        return 'PS-17 loft needs one station per profile';
      if (op.stations_mm[0] !== 0) return 'PS-17 loft stations start at 0';
      if (op.stations_mm.some((s, i) => i > 0 && s <= op.stations_mm[i - 1]!))
        return 'PS-17 loft stations must rise';
      return null;
    }
    case 'revolve':
      return kindOf(op.profile_id) === 'turning'
        ? null
        : `PS-17 revolve needs a turning profile, not ${op.profile_id}`;
    default:
      return null;
  }
}

/**
 * The solid box of one part in the piece's local frame, in integer mm: the union of its solid
 * operations (cuts and bevels never grow it), repeated by each `array`, turned by `rot_z_deg`
 * about its own origin and placed with its min corner at `frame.at`. Null when it has no solid.
 */
export function partBoxMm(part: PartSpecPart): Box3 | null {
  let box: Box3 | null = null;
  for (const op of part.ops) {
    if (op.op === 'array') {
      if (!box) continue;
      const last: Box3 = {
        min: [0, 1, 2].map((i) => box!.min[i]! + (op.n - 1) * op.step[i]!) as Box3['min'],
        max: [0, 1, 2].map((i) => box!.max[i]! + (op.n - 1) * op.step[i]!) as Box3['max'],
      };
      box = unionBox(box, last);
      continue;
    }
    const b = partOpBoxMm(op);
    if (b) box = unionBox(box, b);
  }
  if (!box) return null;
  const sx = box.max[0] - box.min[0];
  const sy = box.max[1] - box.min[1];
  const sz = box.max[2] - box.min[2];
  const [w, d] = part.frame.rot_z_deg % 180 === 0 ? [sx, sy] : [sy, sx];
  const [ax, ay, az] = part.frame.at;
  return { min: [ax, ay, az], max: [ax + w, ay + d, az + sz] };
}

/** The union of every part's solid box, or null when no part has a solid. */
export function partSpecUnionMm(parts: readonly PartSpecPart[]): Box3 | null {
  let u: Box3 | null = null;
  for (const p of parts) {
    const b = partBoxMm(p);
    if (b) u = unionBox(u, b);
  }
  return u;
}

export const PartSpec = z
  .object(
    {
      schema: z.literal(PART_SPEC_SCHEMA),
      family: PartFamily,
      /** The generator that wrote it, for example `table@1`. */
      family_version: z.string().regex(/^[a-z_]+@\d+$/, { error: 'PS-01 family_version' }),
      params: PartSpecParams,
      parts: z
        .array(PartSpecPart)
        .min(1, { error: 'PS-01 a part spec needs at least one part' })
        .max(PART_SPEC_MAX_PARTS, { error: `PS-01 at most ${PART_SPEC_MAX_PARTS} parts` }),
      /** Width, depth, height: the union of the part boxes, computed by code, never typed. */
      envelope: psSize,
    },
    psStrict,
  )
  .strict()
  .superRefine((spec, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    if (!spec.family_version.startsWith(`${spec.family}@`))
      issue(`PS-01 family_version ${spec.family_version} is not a ${spec.family} generator`, [
        'family_version',
      ]);
    const seen = new Set<string>();
    spec.parts.forEach((p, i) => {
      if (seen.has(p.id)) issue(`PS-02 part id ${p.id} repeats`, ['parts', i, 'id']);
      seen.add(p.id);
    });
    // PS-13, one forward pass: a parent must already be seen, so a missing, self, forward or
    // cyclic parent all fail the same test, and no recursion is needed.
    const depth = new Map<string, number>();
    spec.parts.forEach((p, i) => {
      const parent = p.parent ?? null;
      if (parent === null) return void depth.set(p.id, 1);
      const d = depth.get(parent);
      if (d === undefined)
        return issue(`PS-13 part ${p.id} names parent ${parent}, which is not an earlier part`, [
          'parts',
          i,
          'parent',
        ]);
      if (d + 1 > PART_SPEC_MAX_DEPTH)
        issue(`PS-13 part ${p.id} is more than ${PART_SPEC_MAX_DEPTH} levels deep`, [
          'parts',
          i,
          'parent',
        ]);
      if (!depth.has(p.id)) depth.set(p.id, d + 1);
    });
    spec.parts.forEach((p, i) =>
      p.ops.forEach((op, j) => {
        const why = profileOpIssue(op);
        if (why) issue(why, ['parts', i, 'ops', j]);
      }),
    );
    const [ew, ed, eh] = spec.envelope;
    spec.parts.forEach((p, i) => {
      const b = partBoxMm(p);
      if (!b) return issue(`PS-05 part ${p.id} has no solid`, ['parts', i, 'ops']);
      const size = [0, 1, 2].map((k) => b.max[k]! - b.min[k]!);
      if (size.some((s) => s <= 0))
        issue(`PS-05 part ${p.id} has a zero or negative extent`, ['parts', i]);
      if (b.min.some((v) => v < 0) || b.max[0] > ew || b.max[1] > ed || b.max[2] > eh)
        issue(`PS-05 part ${p.id} lies outside the envelope`, ['parts', i, 'frame']);
    });
    const u = partSpecUnionMm(spec.parts);
    if (u && (u.min.some((v) => v !== 0) || u.max[0] !== ew || u.max[1] !== ed || u.max[2] !== eh))
      issue(
        `PS-04 envelope ${ew} x ${ed} x ${eh} is not the union of the parts ` +
          `(${u.min.join(', ')} to ${u.max.join(', ')})`,
        ['envelope'],
      );
  });
export type PartSpec = z.infer<typeof PartSpec>;

/** A furniture placement (DS-035, DS-036). Its room is derived from its position. */
export const PlanFurniture = z
  .object({
    id: PlanId,
    level_id: PlanId,
    item: z
      .object({
        /**
         * `generic` (BF-090, D-BF-0900): a generic piece, not a real product. `catalogue`
         * (DS-035): a catalogue product; `ref` is its product id and `variant_ref` its variant id,
         * checked by the server on save (a maker's size it cannot confirm becomes `user`). `own`
         * (BF-092, D-BF-0924): the person's own item, a size they typed (`size.source` `user`).
         */
        kind: z.enum(['demo_template', 'catalogue', 'generic', 'own']),
        ref: z.string().min(1).max(60),
        variant_ref: z.string().min(1).max(60).nullable(),
        label: z.string().min(1).max(80),
      })
      .strict(),
    category: PlanFurnitureCategory,
    /** Centre of the footprint. */
    x_mm: coord,
    y_mm: coord,
    /** Clockwise; 0 means the front faces +y, as `SceneObject`. */
    rotation_deg: z.number().min(0).lt(360),
    size: PlanFurnitureSize,
    elevation_mm: mm.min(0).max(10_000),
    front_access: FrontAccess,
    floor_layer: z.boolean(),
    layer_id: PlanId.nullable(),
    locked: z.boolean(),
    /** AHS-P02.2: the piece's parts, written by code only; absent on every older plan. */
    part_spec: PartSpec.optional(),
  })
  .strict();
export type PlanFurniture = z.infer<typeof PlanFurniture>;

/** Member text (DS-029). Rendered escaped; screened before any sharing (DS-059). */
export const PlanAnnotation = z
  .object({
    id: PlanId,
    level_id: PlanId,
    kind: z.enum(['text', 'leader', 'room_note']),
    at: planPoint,
    text: z.string().min(1).max(200),
    /** The element a leader or room note points at; null: none. */
    target_id: PlanId.nullable(),
    rotation_deg: z.number().min(0).lt(360),
    size: z.enum(['small', 'medium', 'large']),
    layer_id: PlanId.nullable(),
  })
  .strict();
export type PlanAnnotation = z.infer<typeof PlanAnnotation>;

export const PlanDimAnchor = z.discriminatedUnion('type', [
  z.object({ type: z.literal('node'), node_id: PlanId }).strict(),
  z.object({ type: z.literal('point'), x_mm: coord, y_mm: coord }).strict(),
]);
export type PlanDimAnchor = z.infer<typeof PlanDimAnchor>;

/** A dimension line (DS-029). It never stores its number: the length shown is always computed
 * from the geometry, so it cannot go stale. */
export const PlanDimension = z
  .object({
    id: PlanId,
    level_id: PlanId,
    kind: z.enum(['aligned', 'horizontal', 'vertical']),
    a: PlanDimAnchor,
    b: PlanDimAnchor,
    offset_mm: mm.min(-20_000).max(20_000),
    layer_id: PlanId.nullable(),
  })
  .strict();
export type PlanDimension = z.infer<typeof PlanDimension>;

export const PlanLayerSystemKey = z.enum([
  'walls',
  'openings',
  'rooms',
  'stairs',
  'furniture',
  'annotations',
  'dimensions',
  'underlay',
]);
export type PlanLayerSystemKey = z.infer<typeof PlanLayerSystemKey>;

/** Drawing layers (DS-029). A null `layer_id` on an element means its system layer. */
export const PlanLayer = z
  .object({
    id: PlanId,
    name: z.string().trim().min(1).max(40),
    kind: z.enum(['system', 'user']),
    system_key: PlanLayerSystemKey.nullable(),
    visible: z.boolean(),
    locked: z.boolean(),
  })
  .strict();
export type PlanLayer = z.infer<typeof PlanLayer>;

/**
 * G-22 (0.154.0): a named 3D view the person saved ("Save this view"): the 3D view's own camera (turn,
 * tilt, distance, or where a walker stands). Positions are in plan millimetres (x and y on the sheet,
 * z up from the floor of `level_id`). Kept with the plan version; used later by renders.
 */
/**
 * Scenario 2 W2.06: the shortest section line. A Tatva ASSUMPTION: a cut shorter than one metre shows
 * too little to read; the value is a drawing convention, not a rule from a code.
 */
export const SECTION_MIN_MM = 1_000;

/**
 * Scenario 2 W2.06: a section line drawn once on a level and saved in the scene; the cut itself is
 * computed from the model every time it is viewed. `look` says which side of a to b the viewer
 * looks towards (left or right of a to b in plan axes).
 */
export const PlanSectionLine = z
  .object({
    id: PlanId,
    level_id: PlanId,
    name: z.string().min(1).max(60),
    a: z.object({ x_mm: coord, y_mm: coord }).strict(),
    b: z.object({ x_mm: coord, y_mm: coord }).strict(),
    look: z.enum(['left', 'right']),
  })
  .strict();
export type PlanSectionLine = z.infer<typeof PlanSectionLine>;

/**
 * Scenario 2 W3.03: modular cabinets. A run stands against one face of one wall (`side` is left or
 * right of the wall's a to b direction, maths axes) from `start_mm` (along the wall from its node a)
 * for `length_mm`; its modules follow one another from the start in the a to b direction, so a
 * module's position is the sum of the widths before it. Sizes other than width come from the
 * module library in `@tatva/design` (`modules/library.ts`). A run whose wall is gone is kept and
 * shown as an orphan finding (never dropped). `tier` is the floor run (base, tall and housings)
 * or the wall-hung run above it. Optional, so older plans read unchanged (still `plan-2`).
 */
export const CabinetModuleKind = z.enum([
  'base',
  'sink_base',
  'hob_base',
  'drawer_base',
  'corner_base',
  'tall',
  'appliance_housing',
  'wall',
  'open',
  'filler',
  /** Scenario 2 W3.04: one wardrobe section (its inside fitting on the module). */
  'wardrobe',
]);
export type CabinetModuleKind = z.infer<typeof CabinetModuleKind>;

/** Scenario 2 W3.04: what a wardrobe section holds inside. */
export const WardrobeInside = z.enum(['long_hanging', 'double_hanging', 'shelves', 'drawers']);
export type WardrobeInside = z.infer<typeof WardrobeInside>;

export const PlanCabinetModule = z
  .object({
    id: PlanId,
    kind: CabinetModuleKind,
    width_mm: mm.min(1).max(3_000),
    /** W3.04: a wardrobe section's inside fitting (wardrobe sections only). */
    inside: WardrobeInside.optional(),
    /** W3.04: a loft box above the section (mm, 0 or absent for none). */
    loft_mm: mm.min(0).max(1_200).optional(),
  })
  .strict();
export type PlanCabinetModule = z.infer<typeof PlanCabinetModule>;

export const CabinetCarcass = z.enum(['bwp_ply', 'mr_ply', 'hdhmr', 'particle_board']);
export type CabinetCarcass = z.infer<typeof CabinetCarcass>;

export const PlanCabinetRun = z
  .object({
    id: PlanId,
    level_id: PlanId,
    wall_id: PlanId,
    side: z.enum(['left', 'right']),
    tier: z.enum(['base', 'wall']),
    start_mm: mm.min(0).max(200_000),
    length_mm: mm.min(1).max(20_000),
    modules: z.array(PlanCabinetModule).max(PlanLimits.cabinet_modules),
    carcass: CabinetCarcass,
    /** Carcass board thickness. */
    board_mm: mm.min(12).max(25),
    /** The shutter laminate or paint as its exact code text (W3.01), or null while unchosen. */
    shutter_finish: z.string().trim().min(1).max(80).nullable(),
    hardware: z.enum(['standard', 'soft_close']),
    /** W3.04: a kitchen run (default when absent) or a wardrobe run. */
    family: z.enum(['kitchen', 'wardrobe']).optional(),
    /** W3.04: wardrobe shutters swing on hinges or slide on a track. */
    shutter: z.enum(['hinged', 'sliding']).optional(),
    /** W3.04: the wardrobe carcass height and depth (the library default when absent). */
    height_mm: mm.min(1_200).max(3_000).optional(),
    depth_mm: mm.min(300).max(800).optional(),
  })
  .strict();
export type PlanCabinetRun = z.infer<typeof PlanCabinetRun>;

/**
 * Scenario 2 W3.05: a wall panel design on one face of one wall: a region (from `start_mm` along
 * the wall from its node a, `length_mm` long, from `bottom_mm` above the floor, `height_mm` high),
 * cut into pieces of `module_mm` with `spacing_mm` joints; openings on the wall are cut out with
 * `margin_mm` round them, never covered. Optional in the scene, so older plans read unchanged. A
 * design whose wall is gone is kept and shown as an orphan finding.
 */
export const PanelFamily = z.enum([
  'fluted',
  'slatted',
  'shaker',
  'wainscot',
  'stone_look',
  'pu_wpc',
  'acoustic',
  'metal_glass',
]);
export type PanelFamily = z.infer<typeof PanelFamily>;

export const PlanPanelDesign = z
  .object({
    id: PlanId,
    level_id: PlanId,
    wall_id: PlanId,
    side: z.enum(['left', 'right']),
    family: PanelFamily,
    start_mm: mm.min(0).max(200_000),
    length_mm: mm.min(50).max(20_000),
    bottom_mm: mm.min(0).max(5_000),
    height_mm: mm.min(50).max(6_000),
    module_mm: mm.min(20).max(1_220),
    depth_mm: mm.min(3).max(150),
    spacing_mm: mm.min(0).max(200),
    margin_mm: mm.min(0).max(300),
    fixing: z.enum(['adhesive', 'batten', 'clip', 'screw']),
    /** The finish as its exact code text (W3.01), or null while unchosen. */
    finish: z.string().trim().min(1).max(80).nullable(),
  })
  .strict();
export type PlanPanelDesign = z.infer<typeof PlanPanelDesign>;

export const PlanCamera = z
  .object({
    name: z.string().trim().min(1).max(40),
    level_id: PlanId.nullable(),
    /** Orbit turns about `target` at `distance_mm`; walk stands at `eye` (eye height included). */
    kind: z.enum(['orbit', 'walk']),
    target: z
      .object({ x_mm: coord, y_mm: coord, z_mm: z.number().min(-10_000).max(200_000) })
      .strict(),
    yaw_deg: z.number().min(-3600).max(3600),
    pitch_deg: z.number().min(-90).max(90),
    distance_mm: z.number().min(0).max(2_000_000).nullable(),
    eye: z
      .object({ x_mm: coord, y_mm: coord, z_mm: z.number().min(-10_000).max(200_000) })
      .strict()
      .nullable(),
  })
  .strict();
export type PlanCamera = z.infer<typeof PlanCamera>;

/** The `plan-2` document (DS-006). See the version note at the top of this file. */
export const PlanScene = z
  .object({
    schema: z.literal(PLAN_SCHEMA),
    units: z.literal('mm'),
    name: z.string().trim().min(1).max(80),
    display_units: PlanDisplayUnits,
    /** One per home. */
    plot: PlanPlot.nullable(),
    /** DS-018 (0.62.0): the plot polygon, roads, entrance edge and rule set. Optional: absent or
     * null means no site, and the PS-1 `plot` rectangle is used as before. */
    site: PlanSite.nullable().optional(),
    /** The direction the top of the sheet faces, set only by a person (D-PS-12). */
    facing: Facing.nullable(),
    north: PlanNorth.nullable(),
    /** The default clear height for every level that does not set its own. */
    wall_height: PlanLength,
    levels: z.array(PlanLevel).min(1).max(PlanLimits.levels),
    nodes: z.array(PlanNode).max(PlanLimits.nodes),
    walls: z.array(PlanWall).max(PlanLimits.walls),
    openings: z.array(PlanOpening).max(PlanLimits.openings),
    rooms: z.array(PlanRoom).max(PlanLimits.rooms),
    columns: z.array(PlanColumn).max(PlanLimits.columns),
    stairs: z.array(PlanStair).max(PlanLimits.stairs),
    voids: z.array(PlanVoid).max(PlanLimits.voids),
    furniture: z.array(PlanFurniture).max(PlanLimits.furniture),
    annotations: z.array(PlanAnnotation).max(PlanLimits.annotations),
    dimensions: z.array(PlanDimension).max(PlanLimits.dimensions),
    layers: z.array(PlanLayer).max(PlanLimits.layers),
    brief: PlanBrief.nullable(),
    origin: planOrigin,
    style: planStyle,
    reviews: z.array(PlanReview).max(20),
    /** G-22 (0.154.0): saved 3D views; optional, so older plans read unchanged (still `plan-2`). */
    cameras: z.array(PlanCamera).max(20).optional(),
    /** Scenario 2 W2.06: section lines; optional, so older plans read unchanged (still `plan-2`). */
    section_lines: z.array(PlanSectionLine).max(PlanLimits.section_lines).optional(),
    /** Scenario 2 W3.03: modular cabinet runs; optional, so older plans read unchanged. */
    cabinet_runs: z.array(PlanCabinetRun).max(PlanLimits.cabinet_runs).optional(),
    /** Scenario 2 W3.05: wall panel designs; optional, so older plans read unchanged. */
    panel_designs: z.array(PlanPanelDesign).max(PlanLimits.panel_designs).optional(),
  })
  .strict()
  .superRefine((plan, ctx) => {
    const issue = (message: string, path: (string | number)[]) =>
      ctx.addIssue({ code: 'custom', message, path });
    // Unique ids across every array (the PS-1 message is kept).
    const ids = new Set<string>();
    for (const item of [
      ...plan.levels,
      ...plan.nodes,
      ...plan.walls,
      ...plan.openings,
      ...plan.rooms,
      ...plan.columns,
      ...plan.stairs,
      ...plan.voids,
      ...plan.furniture,
      ...plan.annotations,
      ...plan.dimensions,
      ...plan.layers,
      ...(plan.section_lines ?? []),
      ...plan.rooms.flatMap((r) => r.ceiling_features ?? []),
      ...(plan.cabinet_runs ?? []),
      ...(plan.cabinet_runs ?? []).flatMap((r) => r.modules),
      ...(plan.panel_designs ?? []),
    ]) {
      if (ids.has(item.id)) ctx.addIssue({ code: 'custom', message: `Duplicate id ${item.id}` });
      ids.add(item.id);
    }

    // Levels: unique order, elevations rising with order.
    const levels = new Map(plan.levels.map((l) => [l.id, l]));
    const orders = new Set<number>();
    plan.levels.forEach((l, i) => {
      if (orders.has(l.order)) issue(`Level order ${l.order} repeats`, ['levels', i, 'order']);
      orders.add(l.order);
    });
    const byOrder = [...plan.levels].sort((a, b) => a.order - b.order);
    for (let i = 1; i < byOrder.length; i++) {
      if (byOrder[i]!.elevation.value_mm <= byOrder[i - 1]!.elevation.value_mm)
        issue(`Level ${byOrder[i]!.id} must be higher than the level below it`, ['levels']);
    }
    const onLevel = (id: string, path: (string | number)[], what: string) => {
      if (!levels.has(id)) issue(`${what} is on a missing level`, path);
    };

    // Nodes, walls, openings, rooms (PS-1 messages kept), per level.
    const nodeLevel = new Map(plan.nodes.map((n) => [n.id, n.level_id]));
    plan.nodes.forEach((n, i) => onLevel(n.level_id, ['nodes', i, 'level_id'], `Node ${n.id}`));
    (plan.section_lines ?? []).forEach((l, i) => {
      onLevel(l.level_id, ['section_lines', i, 'level_id'], `Section line ${l.id}`);
      if (Math.hypot(l.b.x_mm - l.a.x_mm, l.b.y_mm - l.a.y_mm) < SECTION_MIN_MM)
        issue(`Section line ${l.id} is shorter than ${SECTION_MIN_MM} mm`, ['section_lines', i]);
    });
    (plan.cabinet_runs ?? []).forEach((r, i) =>
      onLevel(r.level_id, ['cabinet_runs', i, 'level_id'], `Cabinet run ${r.id}`),
    );
    (plan.panel_designs ?? []).forEach((d, i) =>
      onLevel(d.level_id, ['panel_designs', i, 'level_id'], `Panel design ${d.id}`),
    );
    const wallLevel = new Map<string, string>();
    plan.walls.forEach((w, i) => {
      if (!nodeLevel.has(w.a) || !nodeLevel.has(w.b) || w.a === w.b) {
        issue(`Wall ${w.id} needs two different nodes`, ['walls', i]);
      } else if (nodeLevel.get(w.a) !== nodeLevel.get(w.b)) {
        issue(`Wall ${w.id} joins nodes on two levels`, ['walls', i]);
      } else wallLevel.set(w.id, nodeLevel.get(w.a)!);
    });
    const wallIds = new Set(plan.walls.map((w) => w.id));
    const openingLevel = new Map<string, string>();
    plan.openings.forEach((o, i) => {
      if (!wallIds.has(o.wall_id))
        issue(`Opening ${o.id} is on a missing wall`, ['openings', i, 'wall_id']);
      const level = wallLevel.get(o.wall_id);
      if (level) openingLevel.set(o.id, level);
    });
    plan.rooms.forEach((r, i) => onLevel(r.level_id, ['rooms', i, 'level_id'], `Room ${r.id}`));
    for (const l of plan.levels) {
      const count = {
        nodes: plan.nodes.filter((n) => n.level_id === l.id).length,
        walls: [...wallLevel.values()].filter((x) => x === l.id).length,
        openings: [...openingLevel.values()].filter((x) => x === l.id).length,
        rooms: plan.rooms.filter((r) => r.level_id === l.id).length,
      };
      for (const k of ['nodes', 'walls', 'openings', 'rooms'] as const) {
        if (count[k] > PlanLevelLimits[k])
          issue(`Level ${l.id} has more than ${PlanLevelLimits[k]} ${k}`, [k]);
      }
    }

    // Columns, stairs, voids.
    plan.columns.forEach((c, i) =>
      onLevel(c.level_id, ['columns', i, 'level_id'], `Column ${c.id}`),
    );
    const stairIds = new Set(plan.stairs.map((s) => s.id));
    plan.stairs.forEach((s, i) => {
      const from = levels.get(s.from_level_id);
      const to = levels.get(s.to_level_id);
      if (!from || !to) issue(`Stair ${s.id} is on a missing level`, ['stairs', i]);
      else if (from.id === to.id) issue(`Stair ${s.id} must join two levels`, ['stairs', i]);
      else if (to.elevation.value_mm <= from.elevation.value_mm)
        issue(`Stair ${s.id} must rise from its from-level to its to-level`, ['stairs', i]);
    });
    plan.voids.forEach((v, i) => {
      onLevel(v.level_id, ['voids', i, 'level_id'], `Void ${v.id}`);
      if (v.stair_id !== null && !stairIds.has(v.stair_id))
        issue(`Void ${v.id} names a missing stair`, ['voids', i, 'stair_id']);
      // DS-015: a stair's opening is cut in the floor the stair reaches.
      const stair = v.stair_id === null ? undefined : plan.stairs.find((s) => s.id === v.stair_id);
      if (stair && stair.to_level_id !== v.level_id)
        issue(`Void ${v.id} must be on the level its stair reaches`, ['voids', i, 'level_id']);
    });

    // Layers: each system key once; system_key exactly for system layers.
    const layerIds = new Set(plan.layers.map((l) => l.id));
    const keys = new Map<string, number>();
    plan.layers.forEach((l, i) => {
      if ((l.kind === 'system') !== (l.system_key !== null))
        issue(`Layer ${l.id} needs a system key exactly when it is a system layer`, ['layers', i]);
      if (l.system_key) keys.set(l.system_key, (keys.get(l.system_key) ?? 0) + 1);
    });
    for (const k of PlanLayerSystemKey.options) {
      if (keys.get(k) !== 1) issue(`The ${k} system layer must appear exactly once`, ['layers']);
    }
    const layerRef = (id: string | null, path: (string | number)[]) => {
      if (id !== null && !layerIds.has(id)) issue('Names a missing layer', path);
    };

    // Furniture, annotations, dimensions.
    plan.furniture.forEach((f, i) => {
      onLevel(f.level_id, ['furniture', i, 'level_id'], `Furniture ${f.id}`);
      layerRef(f.layer_id, ['furniture', i, 'layer_id']);
    });
    plan.annotations.forEach((a, i) => {
      onLevel(a.level_id, ['annotations', i, 'level_id'], `Annotation ${a.id}`);
      layerRef(a.layer_id, ['annotations', i, 'layer_id']);
      if (a.target_id !== null && (!ids.has(a.target_id) || layerIds.has(a.target_id)))
        issue(`Annotation ${a.id} points at a missing element`, ['annotations', i, 'target_id']);
    });
    plan.dimensions.forEach((d, i) => {
      onLevel(d.level_id, ['dimensions', i, 'level_id'], `Dimension ${d.id}`);
      layerRef(d.layer_id, ['dimensions', i, 'layer_id']);
      for (const end of ['a', 'b'] as const) {
        const anchor = d[end];
        if (anchor.type === 'node' && nodeLevel.get(anchor.node_id) !== d.level_id)
          issue(`Dimension ${d.id} is anchored to a node that is missing or on another level`, [
            'dimensions',
            i,
            end,
          ]);
      }
    });
  });
export type PlanScene = z.infer<typeof PlanScene>;

/** Either version, discriminated on `schema` (as `DesignSceneAny`). Read with this, then upgrade. */
export const PlanSceneAny = z.discriminatedUnion('schema', [PlanSceneV1, PlanScene]);
export type PlanSceneAny = z.infer<typeof PlanSceneAny>;

// ---------------------------------------------------------------------------------------------
// Plan room to room designer link (DS-007, ADR 0004). `projectPlanRoom` in the engine turns one
// plan room into a room-designer scene (`DesignSceneV2`); this shape is what that projection held,
// so `reconcilePlanRoom` can tell later whether the plan, the room scene or both changed. DS-037
// stores it with the link. Lengths are inner-face millimetres in the room designer's frame.

const linkMm = mm.min(0).max(100_000);

export const PlanRoomLinkNotch = z
  .object({ corner: RoomCorner, width_mm: linkMm.min(1), depth_mm: linkMm.min(1) })
  .strict();
export type PlanRoomLinkNotch = z.infer<typeof PlanRoomLinkNotch>;

export const PlanRoomLinkOpening = z
  .object({
    id: PlanId,
    kind: z.enum(['door', 'window']),
    wall: WallSide,
    offset_mm: linkMm,
    width_mm: linkMm.min(1),
    height_mm: mm.min(1).max(10_000),
    sill_mm: mm.min(0).max(10_000),
    swing: DoorSwing.nullable(),
  })
  .strict();
export type PlanRoomLinkOpening = z.infer<typeof PlanRoomLinkOpening>;

/** Keys of `states`: `width`, `depth`, `ceiling_height`, `notch:<corner>:width`,
 * `notch:<corner>:depth` and `opening:<id>:width`. */
export const PlanRoomLinkStateKey = z
  .string()
  .regex(
    /^(width|depth|ceiling_height|notch:(nw|ne|sw|se):(width|depth)|opening:[a-z0-9_-]{1,40}:width)$/,
  );

export const PlanRoomLinkBase = z
  .object({
    room_id: PlanId,
    level_id: PlanId,
    /** The stored plan version projected; null for an unsaved plan. */
    plan_version: z.number().int().min(1).nullable(),
    /** The plan rules version of the engine that projected it (`PLAN_RULES_VERSION`). */
    engine: z.string().min(1).max(60),
    shape: RoomShapeV2,
    width_mm: linkMm.min(1),
    depth_mm: linkMm.min(1),
    ceiling_height_mm: linkMm.min(1),
    wall_thickness_mm: mm.min(1).max(1_000).nullable(),
    notches: z.array(PlanRoomLinkNotch).max(4),
    openings: z.array(PlanRoomLinkOpening).max(20),
    /** The measurement state each projected length had. */
    states: z.record(PlanRoomLinkStateKey, MeasurementState),
  })
  .strict();
export type PlanRoomLinkBase = z.infer<typeof PlanRoomLinkBase>;

export const PlanFindingSeverity = z.enum(['error', 'warning', 'info']);
export const PlanRuleBasis = z.enum([
  'geometric',
  'regulation',
  'guideline',
  'assumption',
  'preference',
]);

export const PlanFinding = z
  .object({
    rule_id: z.string(),
    severity: PlanFindingSeverity,
    basis: PlanRuleBasis,
    message: z.string(),
    element_ids: z.array(z.string()),
    source: z.string().nullable(),
    /** DS-015 (0.61.0): the level the finding is on, set on plans with more than one level. */
    level_id: z.string().optional(),
  })
  .strict();
export type PlanFinding = z.infer<typeof PlanFinding>;

export const PlanStatusStep = z.enum([
  'ai_generated',
  'user_edited',
  'rule_checked',
  'geometry_validated',
  'professionally_reviewed',
  'site_verified',
  'execution_approved',
]);
export type PlanStatusStep = z.infer<typeof PlanStatusStep>;

// ---------------------------------------------------------------------------------------------
// API (PS1.6): plans stored as append-only versions; the server recomputes provenance, findings
// and the status ladder on every save.

export const PlanSummary = z
  .object({
    id: z.uuid(),
    title: z.string(),
    current_version: z.number().int(),
    status: PlanStatusStep,
    errors: z.number().int(),
    warnings: z.number().int(),
    updated_at: isoInstant,
    /** BF-081 / DS-009 (0.95.0): the home project the plan belongs to (always sent by the server). */
    project_id: z.uuid().nullable().optional(),
  })
  .strict();
export type PlanSummary = z.infer<typeof PlanSummary>;

export const PlanList = z.object({ items: z.array(PlanSummary) }).strict();

/** BF-081 / DS-009 (0.95.0): `GET /plans?project_id=` lists one home project's plans. */
export const PlanListQuery = z.object({ project_id: z.uuid().optional() }).strict();
export type PlanListQuery = z.infer<typeof PlanListQuery>;
export type PlanList = z.infer<typeof PlanList>;

export const PlanDetail = z
  .object({
    ...PlanSummary.shape,
    scene: PlanScene,
    findings: z.array(PlanFinding),
    ladder: z.array(
      z.object({ step: PlanStatusStep, reached: z.boolean(), reason: z.string() }).strict(),
    ),
    /** BF-140 / DS-059 (0.100.0): the caller's role on this plan (`plan-share.ts` `PlanRole`). */
    my_role: z.enum(['owner', 'editor', 'commenter', 'viewer']).optional(),
  })
  .strict();
export type PlanDetail = z.infer<typeof PlanDetail>;

// ---------------------------------------------------------------------------------------------
// DS-053 (BF-141, 0.103.0): the validation report. Computed from a stored version (or, on the
// device, from the open plan), never stored. The disclaimer is one fixed string so the web view and
// the print use the same words.

/** DS-053 item 14: the fixed disclaimer (no other report text may claim compliance). */
export const PLAN_REPORT_DISCLAIMER =
  "These checks are Tatva's own reading of the plan against the named sources. They are not a building approval or a certificate of code compliance. Regulation findings need a professional's review.";

export const PlanReportFamily = z.enum([
  'layout',
  'room_sizes',
  'light_air',
  'circulation',
  'furniture',
  'stairs',
  'accessibility',
  'site',
  'vastu',
]);
export type PlanReportFamily = z.infer<typeof PlanReportFamily>;

export const PlanReportFinding = z
  .object({
    /** DS-053 item 11 `findingKey`: rule id, level and sorted element ids. */
    key: z.string().max(4000),
    rule_id: z.string(),
    severity: PlanFindingSeverity,
    basis: PlanRuleBasis,
    message: z.string(),
    element_ids: z.array(z.string()),
    /** The rooms named by `element_ids`, resolved on the plan (empty when none). */
    room_names: z.array(z.string()),
    level_id: z.string().optional(),
    source: z.string().nullable(),
  })
  .strict();
export type PlanReportFinding = z.infer<typeof PlanReportFinding>;

export const PlanValidationReport = z
  .object({
    plan_id: z.uuid().nullable(),
    version: z.number().int().min(1).nullable(),
    title: z.string(),
    rules_version: z.string(),
    generated_at: isoInstant,
    status: PlanStatusStep,
    /** The status stored on the version row when it was saved (null on the device); a difference
     * from `status` means the rules changed since (DS-053 items 15 and 17). */
    stored_status: PlanStatusStep.nullable(),
    summary: z
      .object({
        errors: z.number().int().min(0),
        warnings: z.number().int().min(0),
        info: z.number().int().min(0),
        by_basis: z.record(PlanRuleBasis, z.number().int().min(0)),
      })
      .strict(),
    sections: z.array(
      z
        .object({
          family: PlanReportFamily,
          title: z.string(),
          level_id: z.string().nullable(),
          findings: z.array(PlanReportFinding),
        })
        .strict(),
    ),
    light_air: z.array(
      z
        .object({
          room_id: z.string(),
          room: z.string(),
          level_id: z.string(),
          floor_m2: z.number().min(0),
          glazed_m2: z.number().min(0),
          ratio: z.number().min(0),
          needed_ratio: z.number().nullable(),
        })
        .strict(),
    ),
    measurements: z.array(
      z.object({ source: PlanSource, count: z.number().int().min(0) }).strict(),
    ),
    ladder: z.array(
      z.object({ step: PlanStatusStep, reached: z.boolean(), reason: z.string() }).strict(),
    ),
    disclaimer: z.literal(PLAN_REPORT_DISCLAIMER),
  })
  .strict();
export type PlanValidationReport = z.infer<typeof PlanValidationReport>;

/** `GET /plans/:id/report?version=n`. */
export const PlanReportQuery = z
  .object({ version: z.coerce.number().int().min(1).max(100_000).optional() })
  .strict();
export type PlanReportQuery = z.infer<typeof PlanReportQuery>;

/** DS-006: a client may send `plan-1` or `plan-2`; the server upgrades it and stores `plan-2`. */
export const CreatePlan = z
  .object({
    scene: PlanSceneAny,
    /** BF-081 / DS-009 (0.95.0): the caller's project; absent, the server makes one named after the plan. */
    project_id: z.uuid().optional(),
  })
  .strict();
export type CreatePlan = z.infer<typeof CreatePlan>;

/** BF-081 / DS-011 (0.95.0): what made a version. Clients may send only `save` or `autosave`. */
export const PlanVersionKind = z.enum([
  'save',
  'autosave',
  'restore',
  'import',
  'duplicate',
  'alternative',
  /** Scenario 2 W1.08: a named point ("Client approved layout") copying the saved scene. */
  'checkpoint',
]);
export type PlanVersionKind = z.infer<typeof PlanVersionKind>;
export const PlanVersionNote = z.string().trim().min(1).max(200);

export const SavePlan = z
  .object({
    base_version: z.number().int().min(1),
    scene: PlanSceneAny,
    /** DS-011 (0.95.0): a note for this version ("Save version with a note"). */
    note: PlanVersionNote.optional(),
    /** DS-011 (0.95.0): `autosave` from the editor's schedule, `save` from "Save now". */
    kind: z.enum(['save', 'autosave']).optional(),
  })
  .strict();
export type SavePlan = z.infer<typeof SavePlan>;

/** DS-011 (0.95.0): one stored version in the history list (newest first). */
export const PlanVersionSummary = z
  .object({
    version: z.number().int().min(1),
    kind: PlanVersionKind,
    note: z.string().nullable(),
    status: PlanStatusStep,
    errors: z.number().int(),
    warnings: z.number().int(),
    /** "You" for the caller; otherwise the author's first name, or "Former member" (BF-140 / DS-059). */
    author: z.object({ id: z.uuid(), label: z.string() }).strict(),
    created_at: isoInstant,
    restored_from: z.number().int().nullable(),
    /** Scenario 2 W1.08: the checkpoint's name; null for every other version. */
    label: z.string().max(80).nullable(),
  })
  .strict();
export type PlanVersionSummary = z.infer<typeof PlanVersionSummary>;

/** Scenario 2 W1.08: `POST /plans/{id}/checkpoints`. */
export const PlanCheckpointLabel = z.string().trim().min(1).max(80);
export const CreatePlanCheckpoint = z
  .object({ base_version: z.number().int().min(1), label: PlanCheckpointLabel })
  .strict();
export type CreatePlanCheckpoint = z.infer<typeof CreatePlanCheckpoint>;

export const PlanVersionList = z
  .object({ items: z.array(PlanVersionSummary), next_cursor: z.string().nullable() })
  .strict();
export type PlanVersionList = z.infer<typeof PlanVersionList>;

/** DS-011 (0.95.0): one stored version with its scene and the server's findings. */
export const PlanVersionDetail = z
  .object({
    ...PlanVersionSummary.shape,
    scene: PlanScene,
    findings: z.array(PlanFinding),
    ladder: z.array(
      z.object({ step: PlanStatusStep, reached: z.boolean(), reason: z.string() }).strict(),
    ),
  })
  .strict();
export type PlanVersionDetail = z.infer<typeof PlanVersionDetail>;

export const PlanVersionListQuery = z
  .object({
    cursor: z.string().max(40).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    kind: PlanVersionKind.optional(),
    /** "Show autosaves" off: named saves, restores and the rest, without autosaves. */
    autosaves: z.enum(['true', 'false']).optional(),
  })
  .strict();
export type PlanVersionListQuery = z.infer<typeof PlanVersionListQuery>;

/** DS-011 (0.95.0): restore writes a NEW version from an old one; `base_version` guards a race. */
export const RestorePlanVersion = z
  .object({ base_version: z.number().int().min(1), note: PlanVersionNote.optional() })
  .strict();
export type RestorePlanVersion = z.infer<typeof RestorePlanVersion>;

/** DS-011 (0.95.0): a sibling plan in the same project, from a chosen version. */
export const CreateAlternative = z
  .object({
    from_version: z.number().int().min(1),
    title: z.string().trim().min(1).max(80).optional(),
  })
  .strict();
export type CreateAlternative = z.infer<typeof CreateAlternative>;

/** DS-011 (0.95.0): `?a=&b=` versions of one plan. */
export const PlanCompareQuery = z
  .object({ a: z.coerce.number().int().min(1), b: z.coerce.number().int().min(1) })
  .strict();
export type PlanCompareQuery = z.infer<typeof PlanCompareQuery>;

/** DS-011 (0.95.0): `?left=&right=` current versions of two plans in one project. */
export const PlanPairCompareQuery = z.object({ left: z.uuid(), right: z.uuid() }).strict();
export type PlanPairCompareQuery = z.infer<typeof PlanPairCompareQuery>;

// DS-011 `PlanComparison` lives in `plan-compare.ts` since AHS-P03.6 (it references part rows).

/** DS-019 (0.63.0): which layout engine generates. `v1` is PS-1's band generator; `v2` the
 * rule-based layout search (no AI). Absent: the server's setting `features.plan_generator_v2`. */
export const PlanGeneratorEngine = z.enum(['v1', 'v2']);
export type PlanGeneratorEngine = z.infer<typeof PlanGeneratorEngine>;

/** DS-018 (0.62.0): `site` is optional; with it the server checks the brief against the plot's
 * buildable area and places the plans inside it. DS-019 (0.63.0): optional `engine`. */
export const GeneratePlanRequest = z
  .object({ brief: PlanBrief, site: PlanSite.optional(), engine: PlanGeneratorEngine.optional() })
  .strict();
export type GeneratePlanRequest = z.infer<typeof GeneratePlanRequest>;

/** DS-019: one part of a layout's score, 0 to 100, with its weight (weights are Tatva
 * assumptions, D-DS-157). DS-021 (0.64.0) adds three whole-home keys for homes on two or three
 * floors: `wet_stacking`, `stair_position` and `floor_circulation` (weights D-DS-180). BF-192
 * (0.83.0): `vastu`, present only when Vastu is followed or considered (D-BF-1920). */
export const PlanScoreComponent = z
  .object({
    key: z.enum([
      'area_fit',
      'adjacency',
      'daylight',
      'circulation',
      'compactness',
      'wet_clustering',
      'wet_stacking',
      'stair_position',
      'floor_circulation',
      'vastu',
    ]),
    label: z.string().max(80),
    value: z.number().int().min(0).max(100),
    weight: z.number().min(0).max(100),
  })
  .strict();
export type PlanScoreComponent = z.infer<typeof PlanScoreComponent>;

/** DS-019: a plain sentence about a layout: up to 5 good and 3 to improve. DS-021 (0.64.0): tone
 * `info` for a plain note that is neither (for example that walls above are not checked for
 * structure). */
export const PlanScoreReason = z
  .object({ tone: z.enum(['good', 'bad', 'info']), text: z.string().max(200) })
  .strict();
export type PlanScoreReason = z.infer<typeof PlanScoreReason>;

/** DS-019: the Vastu preference score, separate from the score: only the three existing
 * preferences, only when Vastu is on and the facing is known. A preference, not a building rule.
 * BF-191 (0.75.0, additive): up to 50 items and counts (the Vastu engine v2 may read more rules
 * once SD-13 is decided); optional plan `label`, `north_source`, `assumed`, and a `status` per
 * item. Old documents parse unchanged. */
export const PlanVastuStatus = z.enum([
  'matches',
  'partly_matches',
  'does_not_match',
  'not_applicable',
  'not_evaluated',
]);
export type PlanVastuStatus = z.infer<typeof PlanVastuStatus>;
export const PlanVastuLabel = z.enum([
  'Matches selected preferences',
  'Mostly aligned',
  'Needs attention',
  'Alternative suggested',
  'Not evaluated',
]);
export type PlanVastuLabel = z.infer<typeof PlanVastuLabel>;
export const PLAN_VASTU_MAX_ITEMS = 50;
export const PlanVastuScore = z
  .object({
    met: z.number().int().min(0).max(PLAN_VASTU_MAX_ITEMS),
    of: z.number().int().min(0).max(PLAN_VASTU_MAX_ITEMS),
    items: z
      .array(
        z
          .object({
            id: z.string().max(20),
            text: z.string().max(120),
            met: z.boolean(),
            room: z.string().max(80).nullable(),
            status: PlanVastuStatus.optional(),
          })
          .strict(),
      )
      .max(PLAN_VASTU_MAX_ITEMS),
    note: z.string().max(200),
    label: PlanVastuLabel.optional(),
    /** Where north came from; `from_facing` is derived from the facing, never stored. */
    north_source: z.enum(['user', 'drawing', 'site_verified', 'from_facing']).optional(),
    /** True when north was taken from the facing. */
    assumed: z.boolean().optional(),
    /** BF-192 (0.83.0): the Vastu mode generation used (`follow` or `practical`). */
    mode: z.enum(['follow', 'practical']).optional(),
  })
  .strict();
export type PlanVastuScore = z.infer<typeof PlanVastuScore>;

/** BF-192 (0.83.0): why a Vastu preference was not met in an option. `hard_check:<rule_id>`,
 * `lock:<lock_id>`, `size_loss` or `no_space`. */
export const PlanVastuConflictReason = z
  .string()
  .max(60)
  .regex(/^(hard_check:[A-Za-z0-9-]{1,40}|lock:[A-Za-z0-9_-]{1,40}|size_loss|no_space)$/);
export type PlanVastuConflictReason = z.infer<typeof PlanVastuConflictReason>;

/** BF-192 (0.83.0): a Vastu preference an option could not meet, as a choice: what was wanted,
 * why it was not done, and up to two alternatives with their cost in words (numbers worked out by
 * the engine from the layouts it saw, in the person's units). */
export const PlanVastuConflict = z
  .object({
    rule_id: z.string().max(20),
    wanted: z.string().max(160),
    kept: z.string().max(160),
    reason_code: PlanVastuConflictReason,
    reason_text: z.string().max(240),
    text: z.string().max(400),
    alternatives: z
      .array(z.object({ label: z.string().max(160), cost: z.string().max(200) }).strict())
      .max(2),
  })
  .strict();
export type PlanVastuConflict = z.infer<typeof PlanVastuConflict>;

/** DS-019 (0.63.0): `engine`, `score`, `components`, `reasons` and `vastu` are optional; v1
 * variants carry none of them. Scores are worked out by the server for its answer; a client never
 * sends one. DS-021 (0.64.0): up to nine components and ten reasons (a home on two or three
 * floors adds the whole-home components and notes). BF-192 (0.83.0): up to ten components (a
 * home on two or three floors with Vastu followed adds `vastu` to the nine). */
export const PlanVariant = z
  .object({
    key: z.string(),
    title: z.string(),
    scene: PlanScene,
    findings: z.array(PlanFinding),
    engine: PlanGeneratorEngine.optional(),
    score: z.number().int().min(0).max(100).optional(),
    components: z.array(PlanScoreComponent).max(10).optional(),
    reasons: z.array(PlanScoreReason).max(10).optional(),
    vastu: PlanVastuScore.nullable().optional(),
    /** BF-192 (0.83.0): at most three, highest priority first (D-BF-1923). */
    vastu_conflicts: z.array(PlanVastuConflict).max(3).optional(),
    /** BF-192 (0.83.0): one plain sentence about where the Vastu rooms are. */
    vastu_summary: z.string().max(300).optional(),
  })
  .strict();
export type PlanVariant = z.infer<typeof PlanVariant>;

/** BF-043 (0.77.0): why no layout can be offered (`09` section 4.5). `too_long` is the time
 * limit and `engine_error` an unexpected failure, so every refusal has a cause. */
export const PlanCannotFitCause = z.enum([
  'too_small',
  'too_narrow',
  'rule_cap',
  'shape_unsupported',
  'stair_no_space',
  'too_long',
  'engine_error',
]);
export type PlanCannotFitCause = z.infer<typeof PlanCannotFitCause>;

/** BF-043 (0.77.0): one change that passes the fit precheck, in plain words with its patch. */
export const PlanRelaxSuggestion = z
  .object({
    kind: z.enum([
      'fewer_bedrooms',
      'remove_extra',
      'more_floors',
      'larger_plot',
      'lower_setbacks',
      // BF-044 (0.80.0, additive): one car instead of two or no parking; a wider road side.
      'fewer_cars',
      'wider_plot',
    ]),
    label: z.string().max(300),
    brief_patch: z
      .object({
        bedrooms: z.number().int().min(1).max(4).optional(),
        bathrooms: z.number().int().min(1).max(4).optional(),
        extras: z.array(PlanExtra).max(6).optional(),
        /** BF-044 (0.80.0, additive). */
        parking_cars: z.number().int().min(0).max(PLAN_MAX_PARKING_CARS).optional(),
        attached_baths: z.number().int().min(0).max(4).optional(),
      })
      .strict(),
    floors_above_ground: z.number().int().min(1).max(3).optional(),
    min_plot_m2: z.number().int().positive().optional(),
    /** BF-044 (0.80.0, additive): the road-side width a wider plot needs (calculated). */
    min_frontage_mm: z.number().int().positive().optional(),
    setbacks_mm: z
      .object({
        front: z.number().int().min(0),
        rear: z.number().int().min(0),
        side: z.number().int().min(0),
      })
      .strict()
      .optional(),
  })
  .strict();
export type PlanRelaxSuggestion = z.infer<typeof PlanRelaxSuggestion>;

/** BF-043 (0.77.0): the structured "cannot fit" answer. Every number is worked out by the engine
 * from plan arithmetic (areas, widths, counts); none is personal data. */
export const PlanCannotFit = z
  .object({
    cause: PlanCannotFitCause,
    numbers: z.record(z.string().max(40), z.number()),
    limit: z
      .object({
        kind: z.enum(['coverage', 'far', 'envelope', 'height', 'floors']),
        value: z.number(),
        basis: z.enum(['regulation', 'guideline', 'assumption']),
        source: z.string().max(300),
      })
      .strict()
      .optional(),
    relax_suggestions: z.array(PlanRelaxSuggestion).max(10),
  })
  .strict();
export type PlanCannotFit = z.infer<typeof PlanCannotFit>;

/** DS-019 (0.63.0): `problems` (optional) says in plain words why a layout is missing.
 * BF-043 (0.77.0): `cannot_fit` (optional) carries the cause and numbers of a refusal. */
export const GeneratePlanResult = z
  .object({
    variants: z.array(PlanVariant),
    refused: z.string().nullable(),
    problems: z.array(z.string().max(300)).max(3).optional(),
    cannot_fit: PlanCannotFit.optional(),
  })
  .strict();
export type GeneratePlanResult = z.infer<typeof GeneratePlanResult>;

export const PlanStatus = z.object({ enabled: z.boolean() }).strict();
export type PlanStatus = z.infer<typeof PlanStatus>;

/** `limits.plans` (seed 031, PROPOSED, D-PS-15). */
export const PlanLimitsSetting = z
  .object({
    plans_per_user: z.number().int().min(1),
    versions_per_plan: z.number().int().min(1),
  })
  .strict();
export type PlanLimitsSetting = z.infer<typeof PlanLimitsSetting>;

/**
 * G-21: `plans.input` (seed 083): the confidence band cut-offs for a plan read from a drawing, and the
 * reading caps. Estimates set at build, to be calibrated on the spatial calibration page.
 */
export const PlanInputSetting = z
  .object({
    band_high: z.number().min(0).max(1),
    band_low: z.number().min(0).max(1),
    max_pdf_pages: z.number().int().min(1).max(500),
    max_dxf_bytes: z.number().int().min(1024).max(52428800),
    max_dxf_entities: z.number().int().min(100).max(1000000),
  })
  .strict()
  .refine((s) => s.band_low < s.band_high, { message: 'band_low_below_high' });
export type PlanInputSetting = z.infer<typeof PlanInputSetting>;

/**
 * G-23 (12_FLOORPLAN_3D section 1): the precision sentence every plan export carries in its title
 * block, header or first row. Held once here and imported everywhere.
 */
export const PLAN_PRECISION_SENTENCE =
  'Tatva plans and 3D models are conceptual. They are not engineering-grade drawings, not structural or services designs, and not fit for approval or construction without a registered professional checking them.';

/** Scenario 2 W2.05: `GET /plans/{id}/versions/{version}/views/elevation?room=&wall=` (SVG). */
export const ElevationViewQuery = z.object({ room: PlanId, wall: PlanId }).strict();
export type ElevationViewQuery = z.infer<typeof ElevationViewQuery>;

/** Scenario 2 W2.06: `GET /plans/{id}/versions/{version}/views/section?line=` (SVG). */
export const SectionViewQuery = z.object({ line: PlanId }).strict();
export type SectionViewQuery = z.infer<typeof SectionViewQuery>;

/** Scenario 2 W2.07: `GET /plans/{id}/versions/{version}/views/rcp?level=` (SVG). */
export const RcpViewQuery = z.object({ level: PlanId }).strict();
export type RcpViewQuery = z.infer<typeof RcpViewQuery>;
