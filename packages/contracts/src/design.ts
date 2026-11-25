import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Design Studio vertical slice (TATVA-DOCS/26-AI-DESIGN-PLATFORM, doc 03). A room project holds a
 * canonical scene graph: one rectangular room in integer millimetres, its openings, and placed
 * objects with stable ids. Every room dimension carries its measurement state and provenance
 * (24/04 §4.2, §5): `estimated` values never drive anything that is cut, ordered or built.
 * The scene is versioned append-only; validation is deterministic (`@tatva/design`), never an LLM.
 * Payloads never carry an owner's user id, phone or email.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
/** Stable scene-local id for rooms, openings and objects (client generated, url-safe). */
export const SceneId = z
  .string()
  .regex(/^[a-z0-9_-]{1,40}$/)
  .openapi({ description: 'Stable id inside one scene' });
const mm = z.number().int();

// ---------------------------------------------------------------------------------------------
// Measurements (24/04 §4.2, D-3 in 24/08)

/** Estimated: from a photo, sketch or a guess. Calibrated: scaled from a known reference or a
 * dimensioned plan. Site-verified: measured on site by tape, laser or confirmed scan. */
export const MeasurementState = z.enum(['estimated', 'calibrated', 'site_verified']);
export type MeasurementState = z.infer<typeof MeasurementState>;

export const MeasurementSource = z.enum([
  'tape',
  'laser',
  'lidar_scan',
  'cad_import',
  'pdf_scaled',
  'photo_estimate',
  'sketch',
  'typed_by_user',
  'assumed',
]);
export type MeasurementSource = z.infer<typeof MeasurementSource>;

export const Measurement = z
  .object({
    value_mm: mm.min(1).max(100_000),
    state: MeasurementState,
    source: MeasurementSource,
    /** Plus or minus, per dimension; separate from the 1 mm geometric tolerance (24/04 §4.1). */
    uncertainty_mm: mm.min(0).max(5_000),
    note: z.string().max(200).nullable().optional(),
    /** The person says they measured in the room. Tape, laser and scans are `site_verified` only
     * with this; the API recomputes `state` from `source` and this flag (D-TB-03). */
    on_site_confirmed: z.boolean().optional(),
  })
  .strict();
export type Measurement = z.infer<typeof Measurement>;

// ---------------------------------------------------------------------------------------------
// Room, openings, ceiling

/** Plan coordinates: origin at the north-west inner corner, x east, y south, millimetres. */
export const WallSide = z.enum(['north', 'east', 'south', 'west']);
export type WallSide = z.infer<typeof WallSide>;

export const DoorSwing = z.enum(['in_left', 'in_right', 'out', 'sliding']);
export type DoorSwing = z.infer<typeof DoorSwing>;

export const Opening = z
  .object({
    id: SceneId,
    kind: z.enum(['door', 'window']),
    wall: WallSide,
    /** Distance along the wall from its start (north and south walls start at x 0, east and
     * west walls at y 0) to the near edge of the opening. */
    offset_mm: mm.min(0).max(100_000),
    width: Measurement,
    height_mm: mm.min(1).max(10_000),
    /** Windows only: floor to sill. Doors use 0. */
    sill_mm: mm.min(0).max(10_000),
    /** Doors only; windows use null. */
    swing: DoorSwing.nullable(),
  })
  .strict();
export type Opening = z.infer<typeof Opening>;

export const CeilingStyle = z.enum(['none', 'rectangular', 'rounded_corners', 'cove', 'layered']);
export type CeilingStyle = z.infer<typeof CeilingStyle>;

/** A parametric false ceiling (master prompt §8): a perimeter band dropped below the slab. */
export const CeilingDesign = z
  .object({
    style: CeilingStyle,
    drop_mm: mm.min(0).max(1_000),
    /** Width of the dropped perimeter band from the wall face. */
    band_mm: mm.min(0).max(3_000),
    corner_radius_mm: mm.min(0).max(3_000),
    material_id: z.string().max(60).nullable(),
  })
  .strict();
export type CeilingDesign = z.infer<typeof CeilingDesign>;

export const DesignRoom = z
  .object({
    id: SceneId,
    name: z.string().min(1).max(80),
    room_type: RoomType,
    shape: z.literal('rectangle'),
    width: Measurement,
    depth: Measurement,
    ceiling_height: Measurement,
    /** Haryana Building Code 7.4(2) lets an air-conditioned room be 2.4 m to the underside of
     * the false ceiling (24/research/06 §1.8). */
    air_conditioned: z.boolean(),
    openings: z.array(Opening).max(20),
    floor_material_id: z.string().max(60).nullable(),
    wall_material_id: z.string().max(60).nullable(),
  })
  .strict();
export type DesignRoom = z.infer<typeof DesignRoom>;

// ---------------------------------------------------------------------------------------------
// Objects

export const FurnitureCategory = z.enum([
  'bed',
  'wardrobe',
  'side_table',
  'desk',
  'chair',
  'dresser',
  'bench',
  'sofa',
  'coffee_table',
  'tv_unit',
  'rug',
  'other',
]);
export type FurnitureCategory = z.infer<typeof FurnitureCategory>;

/** How the object opens, for swing and standing-zone rules (24/research/06 WRD-01 to 03). */
export const FrontAccess = z.enum(['none', 'hinged_doors', 'sliding_doors', 'drawers', 'seat']);
export type FrontAccess = z.infer<typeof FrontAccess>;

export const SceneObject = z
  .object({
    id: SceneId,
    catalog_id: z.string().max(60),
    category: FurnitureCategory,
    label: z.string().min(1).max(80),
    /** Centre of the footprint in plan coordinates. */
    x_mm: mm.min(-100_000).max(200_000),
    y_mm: mm.min(-100_000).max(200_000),
    /** Clockwise, 0 means the object's front faces south (+y). */
    rotation_deg: z.number().min(0).lt(360),
    width_mm: mm.min(10).max(20_000),
    depth_mm: mm.min(10).max(20_000),
    height_mm: mm.min(1).max(10_000),
    elevation_mm: mm.min(0).max(10_000),
    material_id: z.string().max(60).nullable(),
    front_access: FrontAccess,
    /** Rugs and similar sit under other objects without colliding. */
    floor_layer: z.boolean(),
    locked: z.boolean(),
    group_id: SceneId.nullable(),
  })
  .strict();
export type SceneObject = z.infer<typeof SceneObject>;

/** Where the scene came from; attribution is kept, the source idea is never modified. */
export const SceneOrigin = z
  .object({
    /** `from_photo` (ARD 11): an approximate room from a workspace photo reading plus typed sizes;
     * `strategy` is then `approximate_from_photo` and `idea_id` null. */
    kind: z.enum(['blank', 'adapted_from_idea', 'variation_of_project', 'from_photo']),
    idea_id: id.nullable(),
    strategy: z.string().max(40).nullable(),
  })
  .strict();
export type SceneOrigin = z.infer<typeof SceneOrigin>;

export const DESIGN_SCENE_SCHEMA_VERSION = 1;

export const DesignScene = z
  .object({
    schema_version: z.literal(DESIGN_SCENE_SCHEMA_VERSION),
    units: z.literal('mm'),
    room: DesignRoom,
    ceiling: CeilingDesign,
    objects: z.array(SceneObject).max(200),
    origin: SceneOrigin,
  })
  .strict()
  .superRefine((scene, ctx) => {
    const seen = new Set<string>([scene.room.id]);
    for (const item of [...scene.room.openings, ...scene.objects]) {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: 'custom', message: `Duplicate scene id ${item.id}` });
      }
      seen.add(item.id);
    }
  });
export type DesignScene = z.infer<typeof DesignScene>;

// ---------------------------------------------------------------------------------------------
// Validation report (deterministic, `@tatva/design` validate())

export const FindingSeverity = z.enum(['error', 'warning', 'info']);
export type FindingSeverity = z.infer<typeof FindingSeverity>;

/** regulation: a published code value, always "flag for professional review"; guideline: an
 * industry guideline; assumption: an unverified project assumption (warnings only);
 * geometric: a pure geometry check that needs no published number. */
export const RuleBasis = z.enum(['regulation', 'guideline', 'assumption', 'geometric']);
export type RuleBasis = z.infer<typeof RuleBasis>;

export const ValidationFinding = z
  .object({
    rule_id: z.string().max(20),
    severity: FindingSeverity,
    basis: RuleBasis,
    message: z.string().max(400),
    object_ids: z.array(SceneId),
    measured_mm: z.number().int().nullable(),
    required_mm: z.number().int().nullable(),
    source: z.string().max(200),
    /** The weakest measurement state among the room dimensions this finding depends on. */
    depends_on_state: MeasurementState.nullable(),
  })
  .strict();
export type ValidationFinding = z.infer<typeof ValidationFinding>;

export const ExecutionReadiness = z.enum([
  'concept_only',
  'needs_site_verification',
  'ready_for_review',
]);
export type ExecutionReadiness = z.infer<typeof ExecutionReadiness>;

export const ValidationReport = z
  .object({
    engine: z.string().max(40),
    rules_version: z.string().max(20),
    errors: z.number().int().min(0),
    warnings: z.number().int().min(0),
    findings: z.array(ValidationFinding),
    readiness: ExecutionReadiness,
  })
  .strict();
export type ValidationReport = z.infer<typeof ValidationReport>;

// ---------------------------------------------------------------------------------------------
// Design DNA (master prompt §4.3): every field says how it is known.

/** professional_tagged: chosen by the verified professional; image_extracted: computed from the
 * photo's pixels (dominant colours); unknown: not known and never guessed. */
export const DnaBasis = z.enum(['professional_tagged', 'image_extracted', 'unknown']);
export type DnaBasis = z.infer<typeof DnaBasis>;

export const DesignDna = z
  .object({
    idea_id: id,
    styles: z.object({ values: z.array(z.string()), basis: DnaBasis }).strict(),
    room: z.object({ value: RoomType.nullable(), basis: DnaBasis }).strict(),
    materials: z.object({ values: z.array(z.string()), basis: DnaBasis }).strict(),
    palette: z.object({ values: z.array(z.string()), basis: DnaBasis }).strict(),
    /** Never inferred from a photo; always `unknown` until a professional enters them. */
    dimensions: z.object({ basis: z.literal('unknown') }).strict(),
    source: z
      .object({
        kind: z.literal('verified_professional_portfolio'),
        professional_name: z.string(),
        professional_slug: z.string(),
        usage: z.literal('reference_only'),
      })
      .strict(),
  })
  .strict();
export type DesignDna = z.infer<typeof DesignDna>;

// ---------------------------------------------------------------------------------------------
// Library (master prompt §5 stage 5)

export const LibraryVerification = z.enum([
  'demo_template',
  'manufacturer_confirmed',
  'professional_verified',
]);
export type LibraryVerification = z.infer<typeof LibraryVerification>;

export const LibraryItem = z
  .object({
    id: z.string().max(60),
    category: FurnitureCategory,
    label: z.string(),
    styles: z.array(z.string()),
    width_mm: mm,
    depth_mm: mm,
    height_mm: mm,
    front_access: FrontAccess,
    default_material_id: z.string(),
    material_ids: z.array(z.string()),
    verification: LibraryVerification,
    source_note: z.string(),
  })
  .strict();
export type LibraryItem = z.infer<typeof LibraryItem>;

export const LibraryMaterial = z
  .object({
    id: z.string().max(60),
    label: z.string(),
    family: z.enum([
      'wood',
      'laminate',
      'veneer',
      'stone',
      'fabric',
      'metal',
      'paint',
      'gypsum',
      'tile',
    ]),
    tone: z.enum(['light', 'medium', 'dark']),
    /** Swatch colour for the plan and the 3D view; not a colour-accurate render. */
    swatch_hex: z.string().regex(/^#[0-9A-F]{6}$/),
    /** The `tags` slug (kind material) this matches in Ideas, for Design DNA matching. */
    tag_slug: z.string().nullable(),
    verification: LibraryVerification,
  })
  .strict();
export type LibraryMaterial = z.infer<typeof LibraryMaterial>;

// ---------------------------------------------------------------------------------------------
// Projects API

export const DesignVisibility = z.enum(['private', 'link']);
export type DesignVisibility = z.infer<typeof DesignVisibility>;

export const DesignProjectSummary = z
  .object({
    id,
    title: z.string(),
    room_type: RoomType,
    visibility: DesignVisibility,
    version: z.number().int().min(0),
    source_idea_id: id.nullable(),
    readiness: ExecutionReadiness.nullable(),
    errors: z.number().int().min(0),
    warnings: z.number().int().min(0),
    updated_at: isoInstant,
  })
  .strict();
export type DesignProjectSummary = z.infer<typeof DesignProjectSummary>;

export const DesignAttribution = z
  .object({
    idea_id: id,
    professional_name: z.string(),
    professional_slug: z.string(),
    /** Fixed wording: the professional is credited for the reference, never as author. */
    line: z.string(),
  })
  .strict();
export type DesignAttribution = z.infer<typeof DesignAttribution>;

/** `scene` and `validation` are null until the room is entered (version 0): a project may be saved
 * before its dimensions are known (master prompt §6 stage 1). */
export const DesignProject = z
  .object({
    id,
    title: z.string(),
    room_type: RoomType,
    visibility: DesignVisibility,
    version: z.number().int().min(0),
    scene: DesignScene.nullable(),
    validation: ValidationReport.nullable(),
    attribution: DesignAttribution.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type DesignProject = z.infer<typeof DesignProject>;

export const DesignProjectList = z.object({ items: z.array(DesignProjectSummary) }).strict();
export type DesignProjectList = z.infer<typeof DesignProjectList>;

export const CreateDesignProject = z
  .object({
    title: z.string().trim().min(1).max(80),
    room_type: RoomType,
    source_idea_id: id.nullable().optional(),
  })
  .strict();
export type CreateDesignProject = z.infer<typeof CreateDesignProject>;

/** Optimistic concurrency: the write fails with 409 DESIGN_VERSION_CONFLICT unless
 * `base_version` is the current version. */
export const SaveDesignScene = z
  .object({ base_version: z.number().int().min(0), scene: DesignScene })
  .strict();
export type SaveDesignScene = z.infer<typeof SaveDesignScene>;

export const DesignVersionSummary = z
  .object({
    version: z.number().int().min(1),
    errors: z.number().int().min(0),
    warnings: z.number().int().min(0),
    created_at: isoInstant,
  })
  .strict();
export const DesignVersionList = z.object({ items: z.array(DesignVersionSummary) }).strict();
export type DesignVersionList = z.infer<typeof DesignVersionList>;

export const AdaptRequest = z.object({ idea_id: id.nullable().optional() }).strict();
export type AdaptRequest = z.infer<typeof AdaptRequest>;

export const ItemSignal = z
  .object({
    signal: z.enum(['style_match', 'material_match', 'geometric_fit', 'room_suitability']),
    score: z.number().min(0).max(1),
    reason: z.string(),
  })
  .strict();
export type ItemSignal = z.infer<typeof ItemSignal>;

export const AdaptCandidate = z
  .object({
    strategy: z.string().max(40),
    title: z.string(),
    intent: z.string(),
    scene: DesignScene,
    validation: ValidationReport,
    /** Why each library item was chosen, signal by signal (rule-based, not a trained model). */
    picks: z.array(
      z
        .object({ object_id: SceneId, catalog_id: z.string(), signals: z.array(ItemSignal) })
        .strict(),
    ),
    unplaced: z.array(z.string()),
  })
  .strict();
export type AdaptCandidate = z.infer<typeof AdaptCandidate>;

export const AdaptResult = z
  .object({
    method: z.literal('rule_based_layout_v1'),
    dna: DesignDna.nullable(),
    candidates: z.array(AdaptCandidate),
  })
  .strict();
export type AdaptResult = z.infer<typeof AdaptResult>;

export const ShareDesignRequest = z.object({ visibility: DesignVisibility }).strict();
export type ShareDesignRequest = z.infer<typeof ShareDesignRequest>;

/** The link token is shown once, when made; only its SHA-256 is stored. Making a new link
 * replaces the old one; `private` revokes it. */
export const ShareDesignResult = z
  .object({ visibility: DesignVisibility, token: z.string().nullable() })
  .strict();
export type ShareDesignResult = z.infer<typeof ShareDesignResult>;

/** `GET /design/status`: a separate route, so installed builds that parse `AppFlags` strictly
 * never see a new key (D-MB2-03). */
export const DesignStatus = z.object({ enabled: z.boolean() }).strict();
export type DesignStatus = z.infer<typeof DesignStatus>;

export const ShareTokenParam = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** Read-only view for a link holder: no owner identity, no version history. */
export const SharedDesign = z
  .object({
    title: z.string(),
    room_type: RoomType,
    scene: DesignScene,
    validation: ValidationReport,
    attribution: DesignAttribution.nullable(),
    updated_at: isoInstant,
  })
  .strict();
export type SharedDesign = z.infer<typeof SharedDesign>;

export const DesignLibrary = z
  .object({ items: z.array(LibraryItem), materials: z.array(LibraryMaterial) })
  .strict();
export type DesignLibrary = z.infer<typeof DesignLibrary>;

/** `limits.design` (seed 019, PROPOSED values, D-AID-12). */
export const DesignLimitsSetting = z
  .object({
    projects_per_user: z.number().int().min(1),
    versions_per_project: z.number().int().min(1),
  })
  .strict();
export type DesignLimitsSetting = z.infer<typeof DesignLimitsSetting>;

// ---------------------------------------------------------------------------------------------
// Bench sizing (TB-7, D-TB-46, D-TB-47): `POST /design/projects/{id}/bench-options`. Mirrors
// `packages/design/src/sizing.ts`; the values behind it are D-AID-27 (REVIEW) and F-11 (open).

/** The request: one wall, optionally one stretch of it (mm from the wall's start). */
export const BenchRequest = z
  .object({
    wall: WallSide,
    users: z.number().int().min(1).max(6).optional(),
    storage: z.boolean().optional(),
    material_id: z.string().max(60).optional(),
    segment: z
      .object({ from_mm: mm.min(0).max(30_000), to_mm: mm.min(0).max(30_000) })
      .strict()
      .refine((s) => s.to_mm > s.from_mm, { message: 'to_mm after from_mm' })
      .optional(),
  })
  .strict();
export type BenchRequest = z.infer<typeof BenchRequest>;

export const BenchSpanCheck = z
  .object({
    panel: z.string(),
    span_mm: z.number(),
    deflection_mm: z.number(),
    limit_mm: z.number(),
    ok: z.boolean(),
    needs_centre_leg: z.boolean(),
    formula: z.string(),
  })
  .strict();
export type BenchSpanCheck = z.infer<typeof BenchSpanCheck>;

export const BenchOption = z
  .object({
    key: z.enum(['A', 'B', 'C']),
    label: z.string(),
    length_mm: z.number(),
    depth_mm: z.number(),
    seat_height_mm: z.number(),
    /** Null when no position fits without a new error: never offered (TC-04). */
    object: SceneObject.nullable(),
    occupied_m2: z.number(),
    front_clear_mm: z.number().nullable(),
    sofa_gap_mm: z.number().nullable(),
    seats_comfortable: z.number().int(),
    seats_tight: z.number().int(),
    span: BenchSpanCheck,
    proportion: z
      .object({ of_wall: z.number(), of_sofa: z.number().nullable(), reading: z.string() })
      .strict(),
    quantities: z.array(
      z
        .object({
          item: z.string(),
          quantity: z.number(),
          unit: z.enum(['m²', 'm', 'nos']),
          formula: z.string(),
        })
        .strict(),
    ),
    findings: z.array(ValidationFinding),
    warnings: z.array(z.string()),
    reasons: z.array(z.string()),
    depends_on_state: MeasurementState.nullable(),
    recommended: z.boolean(),
    /** How much longer than the clear run, when it does not fit. */
    shortfall_mm: z.number().nullable(),
  })
  .strict();
export type BenchOption = z.infer<typeof BenchOption>;

export const BenchProposal = z
  .object({
    wall: WallSide,
    wall_length_mm: z.number(),
    free_run_mm: z.number(),
    users: z.number().int(),
    options: z.array(BenchOption).length(3),
    /** The assumptions used (D-AID-27), with their source line. */
    assumptions: z.record(z.string(), z.union([z.number(), z.string()])),
  })
  .strict();
export type BenchProposal = z.infer<typeof BenchProposal>;

// ---------------------------------------------------------------------------------------------
// Scene v2 (TB-8, D-TB-55 to D-TB-61). Beside v1, never instead of it: installed apps parse v1
// strictly, so every v1 shape above stays exactly as it was. Only clients that send
// `x-tatva-scene-versions: 2` receive these (D-TB-56). A v2 room is the v1 rectangle, optionally
// with corner notches (an L-shaped room, D-TB-59), plus columns, beams, service points and
// project overrides of assumption rules with a reason.

export const DESIGN_SCENE_V2_SCHEMA_VERSION = 2;

/** Plan corners: nw is the origin (x 0, y 0), ne is x W, se is x W and y D, sw is y D. */
export const RoomCorner = z.enum(['nw', 'ne', 'sw', 'se']);
export type RoomCorner = z.infer<typeof RoomCorner>;

/** A rectangle cut out of one corner of the room: `width` along x, `depth` along y. */
export const RoomNotch = z
  .object({ corner: RoomCorner, width: Measurement, depth: Measurement })
  .strict();
export type RoomNotch = z.infer<typeof RoomNotch>;

export const RoomShapeV2 = z.enum(['rectangle', 'l_shape']);
export type RoomShapeV2 = z.infer<typeof RoomShapeV2>;

export const DesignRoomV2 = z
  .object({
    ...DesignRoom.shape,
    shape: RoomShapeV2,
    /** At most one per corner. `l_shape` needs at least one; `rectangle` none. */
    notches: z.array(RoomNotch).max(4),
    /** Drawn only (the plan stays measured from the inner wall faces). */
    wall_thickness_mm: mm.min(1).max(1_000).nullable(),
  })
  .strict();
export type DesignRoomV2 = z.infer<typeof DesignRoomV2>;

/** A column standing on the floor, floor to ceiling. `x_mm` and `y_mm` are its centre. */
export const StructureColumn = z
  .object({
    id: SceneId,
    kind: z.literal('column'),
    x_mm: mm.min(-100_000).max(200_000),
    y_mm: mm.min(-100_000).max(200_000),
    width: Measurement,
    depth: Measurement,
  })
  .strict();
export type StructureColumn = z.infer<typeof StructureColumn>;

/** A beam across the whole room under the slab. Axis x runs left to right (west to east), at
 * `offset_mm` from the top (north) wall to its centre line; axis y runs top to bottom, at
 * `offset_mm` from the left (west) wall. `depth_below` is how far it hangs below the ceiling. */
export const StructureBeam = z
  .object({
    id: SceneId,
    kind: z.literal('beam'),
    axis: z.enum(['x', 'y']),
    offset_mm: mm.min(0).max(100_000),
    width_mm: mm.min(1).max(5_000),
    depth_below: Measurement,
  })
  .strict();
export type StructureBeam = z.infer<typeof StructureBeam>;

export const StructureElement = z.discriminatedUnion('kind', [StructureColumn, StructureBeam]);
export type StructureElement = z.infer<typeof StructureElement>;

export const ServiceKind = z.enum(['switch_board', 'water', 'drain', 'ac_drain', 'gas']);
export type ServiceKind = z.infer<typeof ServiceKind>;

/** A service point on a wall: `position` is the distance along the wall from its start (as for
 * openings) to the point, measured so it carries a state; `height_mm` is above the floor. */
export const ServicePoint = z
  .object({
    id: SceneId,
    kind: ServiceKind,
    wall: WallSide,
    position: Measurement,
    height_mm: mm.min(0).max(10_000),
  })
  .strict();
export type ServicePoint = z.infer<typeof ServicePoint>;

/** A project value for an assumption rule, with the reason (D-TB-61). `values` names the rule's
 * fields (`value_mm`, `preferred_mm`). Geometry and regulation rules are never overridable; the
 * API answers 422 DESIGN_OVERRIDE_NOT_ALLOWED for them. */
export const RuleOverride = z
  .object({
    rule_id: z.string().regex(/^[A-Z0-9-]{2,20}$/),
    values: z
      .record(z.string().regex(/^[a-z_]{1,40}$/), mm.min(0).max(100_000))
      .refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 4, {
        message: 'One to four values',
      }),
    reason: z.string().trim().min(10).max(300),
    by_user_id: id.nullable(),
    at: isoInstant.nullable(),
  })
  .strict();
export type RuleOverride = z.infer<typeof RuleOverride>;

const NOTCH_X_PAIRS: [RoomCorner, RoomCorner][] = [
  ['nw', 'ne'],
  ['sw', 'se'],
];
const NOTCH_Y_PAIRS: [RoomCorner, RoomCorner][] = [
  ['nw', 'sw'],
  ['ne', 'se'],
];

export const DesignSceneV2 = z
  .object({
    schema_version: z.literal(DESIGN_SCENE_V2_SCHEMA_VERSION),
    units: z.literal('mm'),
    room: DesignRoomV2,
    ceiling: CeilingDesign,
    objects: z.array(SceneObject).max(200),
    structure: z.array(StructureElement).max(40),
    services: z.array(ServicePoint).max(40),
    rule_overrides: z.array(RuleOverride).max(30),
    origin: SceneOrigin,
  })
  .strict()
  .superRefine((scene, ctx) => {
    const seen = new Set<string>([scene.room.id]);
    for (const item of [
      ...scene.room.openings,
      ...scene.objects,
      ...scene.structure,
      ...scene.services,
    ]) {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: 'custom', message: `Duplicate scene id ${item.id}` });
      }
      seen.add(item.id);
    }
    const { room } = scene;
    if (room.shape === 'l_shape' && room.notches.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'An L-shaped room needs at least one notch' });
    }
    if (room.shape === 'rectangle' && room.notches.length > 0) {
      ctx.addIssue({ code: 'custom', message: 'A rectangular room has no notches' });
    }
    const byCorner = new Map<RoomCorner, RoomNotch>();
    for (const n of room.notches) {
      if (byCorner.has(n.corner)) {
        ctx.addIssue({ code: 'custom', message: `Two notches at corner ${n.corner}` });
      }
      byCorner.set(n.corner, n);
      if (n.width.value_mm >= room.width.value_mm || n.depth.value_mm >= room.depth.value_mm) {
        ctx.addIssue({ code: 'custom', message: `Notch ${n.corner} is as large as the room` });
      }
    }
    // Two notches on the same side must leave some wall between them.
    for (const [a, b] of NOTCH_X_PAIRS) {
      const na = byCorner.get(a);
      const nb = byCorner.get(b);
      if (na && nb && na.width.value_mm + nb.width.value_mm >= room.width.value_mm) {
        ctx.addIssue({ code: 'custom', message: `Notches ${a} and ${b} meet` });
      }
    }
    for (const [a, b] of NOTCH_Y_PAIRS) {
      const na = byCorner.get(a);
      const nb = byCorner.get(b);
      if (na && nb && na.depth.value_mm + nb.depth.value_mm >= room.depth.value_mm) {
        ctx.addIssue({ code: 'custom', message: `Notches ${a} and ${b} meet` });
      }
    }
    const rules = new Set<string>();
    for (const o of scene.rule_overrides) {
      if (rules.has(o.rule_id)) {
        ctx.addIssue({ code: 'custom', message: `Two overrides for ${o.rule_id}` });
      }
      rules.add(o.rule_id);
    }
  });
export type DesignSceneV2 = z.infer<typeof DesignSceneV2>;

/** Any stored or sent scene: v1 or v2, told apart by `schema_version`. */
export const DesignSceneAny = z.discriminatedUnion('schema_version', [DesignScene, DesignSceneV2]);
export type DesignSceneAny = z.infer<typeof DesignSceneAny>;

/** The save body for updated apps: a v1 or a v2 scene (D-TB-57: a v1 save over a scene that uses
 * v2-only parts answers 409 DESIGN_SCENE_NEWER). */
export const SaveDesignSceneAny = z
  .object({ base_version: z.number().int().min(0), scene: DesignSceneAny })
  .strict();
export type SaveDesignSceneAny = z.infer<typeof SaveDesignSceneAny>;

/** The v2 responses: identical to v1 with the scene typed as v2, for clients that ask for v2. */
export const DesignProjectV2 = z
  .object({ ...DesignProject.shape, scene: DesignSceneV2.nullable() })
  .strict();
export type DesignProjectV2 = z.infer<typeof DesignProjectV2>;

export const AdaptCandidateV2 = z
  .object({ ...AdaptCandidate.shape, scene: DesignSceneV2 })
  .strict();
export type AdaptCandidateV2 = z.infer<typeof AdaptCandidateV2>;

export const AdaptResultV2 = z
  .object({ ...AdaptResult.shape, candidates: z.array(AdaptCandidateV2) })
  .strict();
export type AdaptResultV2 = z.infer<typeof AdaptResultV2>;

export const SharedDesignV2 = z.object({ ...SharedDesign.shape, scene: DesignSceneV2 }).strict();
export type SharedDesignV2 = z.infer<typeof SharedDesignV2>;

// ---------------------------------------------------------------------------------------------
// Exports (TB-10, D-TB-92): the saved scene as a plan drawing (DXF) or a 3D model (glTF binary),
// computed by pure functions in `@tatva/design`. The file travels as base64 inside one JSON
// response: no signed URL, nothing stored. Sizes come from the scene; estimated sizes are marked.

export const DesignExportFormat = z.enum(['dxf', 'glb']);
export type DesignExportFormat = z.infer<typeof DesignExportFormat>;

export const DesignExportQuery = z.object({ format: DesignExportFormat }).strict();
export type DesignExportQuery = z.infer<typeof DesignExportQuery>;

export const DesignExport = z
  .object({
    format: DesignExportFormat,
    /** Safe file name: a slug of the project title plus `.dxf` or `.glb`. */
    filename: z.string().regex(/^[a-z0-9-]{1,60}\.(dxf|glb)$/),
    content_type: z.enum(['application/dxf', 'model/gltf-binary']),
    /** Length of the decoded file in bytes. */
    bytes: z.number().int().positive(),
    data_base64: z.string().min(1),
    /** DXF is drawn in millimetres, glTF in metres. */
    units: z.enum(['mm', 'm']),
    /** Measurements in the scene that are estimated (the file marks them " est."). */
    estimated_count: z.number().int().nonnegative(),
    engine: z.string().min(1),
    generated_at: isoInstant,
  })
  .strict()
  .openapi({ description: 'A design file for free CAD and 3D viewers (TB-10, D-TB-92)' });
export type DesignExport = z.infer<typeof DesignExport>;
