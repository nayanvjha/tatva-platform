import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Plan Studio (PS-1, TATVA-DOCS/32-AI-DESIGN-STUDIO/03 §6, D-PS-03). A whole-home floor plan as
 * one JSON document in integer millimetres with stable ids: the single source of truth for the 2D
 * plan, 3D views, exports, quantities and checks. Walls are stored; rooms are derived from the
 * walls around each room's anchor point (D-PS-04). Every wall length and opening carries its
 * provenance (D-PS-05). The language model never writes this document: the deterministic engine
 * in `@tatva/design` (plan/*) does, from a brief or from typed commands.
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

export const PlanNode = z.object({ id: PlanId, x_mm: coord, y_mm: coord }).strict();
export type PlanNode = z.infer<typeof PlanNode>;

export const WallKind = z.enum(['exterior', 'interior']);
export type WallKind = z.infer<typeof WallKind>;

export const PlanWall = z
  .object({
    id: PlanId,
    a: PlanId,
    b: PlanId,
    thickness_mm: mm.min(50).max(1_000),
    kind: WallKind,
    /** The provenance of this wall's length; the length itself is the distance between nodes. */
    length: Provenance,
  })
  .strict();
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

export const PlanRoom = z
  .object({
    id: PlanId,
    name: z.string().trim().min(1).max(40),
    type: RoomType,
    anchor: z.object({ x_mm: coord, y_mm: coord }).strict(),
  })
  .strict();
export type PlanRoom = z.infer<typeof PlanRoom>;

export const Facing = z.enum(['north', 'east', 'south', 'west']);
export type Facing = z.infer<typeof Facing>;

export const HomeKind = z.enum(['apartment', 'independent_house']);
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

/** The structured brief (spec §3.1, §8): what the generator reads. Never a free prompt. */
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
    extras: z.array(z.enum(['pooja', 'study', 'utility', 'store', 'balcony', 'foyer'])).max(6),
    priorities: z.array(PlanPriority).max(6),
    vastu: z.boolean(),
    budget: BudgetBand,
  })
  .strict();
export type PlanBrief = z.infer<typeof PlanBrief>;

export const PlanUnderlay = z
  .object({
    file_name: z.string().max(200),
    width_px: z.number().int().min(1).max(20_000),
    height_px: z.number().int().min(1).max(20_000),
    mm_per_px: z.number().positive().max(10_000),
    calibrated: z.boolean(),
    opacity: z.number().min(0).max(1),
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

export const PLAN_SCHEMA = 'plan-1';

export const PlanLimits = { walls: 400, nodes: 800, openings: 200, rooms: 100 } as const;

export const PlanScene = z
  .object({
    schema: z.literal(PLAN_SCHEMA),
    units: z.literal('mm'),
    name: z.string().trim().min(1).max(80),
    plot: z.object({ width: PlanLength, depth: PlanLength }).strict().nullable(),
    facing: Facing.nullable(),
    wall_height: PlanLength,
    nodes: z.array(PlanNode).max(PlanLimits.nodes),
    walls: z.array(PlanWall).max(PlanLimits.walls),
    openings: z.array(PlanOpening).max(PlanLimits.openings),
    rooms: z.array(PlanRoom).max(PlanLimits.rooms),
    underlay: PlanUnderlay.nullable(),
    brief: PlanBrief.nullable(),
    origin: z
      .object({
        kind: z.enum(['generated', 'uploaded', 'blank']),
        variant: z.string().max(40).nullable(),
        seed: z.number().int().nullable(),
        /** True once a person changed a generated plan (status ladder, spec §7.2). */
        edited: z.boolean(),
      })
      .strict(),
    /** Floor and wall styles for 3D; never coordinates (spec §8.4). */
    style: z.object({ floor: z.string().max(40), wall: z.string().max(40) }).strict(),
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
export type PlanScene = z.infer<typeof PlanScene>;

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
  })
  .strict();
export type PlanSummary = z.infer<typeof PlanSummary>;

export const PlanList = z.object({ items: z.array(PlanSummary) }).strict();
export type PlanList = z.infer<typeof PlanList>;

export const PlanDetail = z
  .object({
    ...PlanSummary.shape,
    scene: PlanScene,
    findings: z.array(PlanFinding),
    ladder: z.array(
      z.object({ step: PlanStatusStep, reached: z.boolean(), reason: z.string() }).strict(),
    ),
  })
  .strict();
export type PlanDetail = z.infer<typeof PlanDetail>;

export const CreatePlan = z.object({ scene: PlanScene }).strict();
export type CreatePlan = z.infer<typeof CreatePlan>;

export const SavePlan = z
  .object({ base_version: z.number().int().min(1), scene: PlanScene })
  .strict();
export type SavePlan = z.infer<typeof SavePlan>;

export const GeneratePlanRequest = z.object({ brief: PlanBrief }).strict();
export type GeneratePlanRequest = z.infer<typeof GeneratePlanRequest>;

export const PlanVariant = z
  .object({
    key: z.string(),
    title: z.string(),
    scene: PlanScene,
    findings: z.array(PlanFinding),
  })
  .strict();
export type PlanVariant = z.infer<typeof PlanVariant>;

export const GeneratePlanResult = z
  .object({ variants: z.array(PlanVariant), refused: z.string().nullable() })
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
