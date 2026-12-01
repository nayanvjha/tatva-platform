import { z } from './zod';
import { AiRuleBasis } from './ai-rules';
import { DesignOutputStatus } from './design-status';
import type { ConceptBrief } from './image-engine';

/**
 * AI3-09 (TATVA-DOCS/43-TATVA-AI-3): furniture and material intelligence. "Design a dining chair"
 * gives a structured spec, a concept picture (through AI3-07's "Start from an idea" route) and an
 * honest list of what is still missing before the piece can be made.
 *
 * The model proposes, code decides (North Star P3, P5, P8):
 * - Tatva AI (`furniture_spec`, inline through the gateway) reads the member's words and returns
 *   values, each saying whether the member gave it. Code keeps a member value only when it can tie
 *   it to the member's input (a typed field, or the same number or words in their text). A value
 *   the member did not give is kept as `proposed` only for a parameter that has a Tatva range rule
 *   (`FUR-*`, `@tatva/design` furniture rules); every other parameter without a member value stays
 *   missing. A missing dimension is a question, never an invented value.
 * - Materials come only from active `knowledge_items` (kind `material`) and catalogue finishes a
 *   manufacturer confirmed. Anything else the model names is dropped. Ids are stored, not text.
 * - Structure is never proposed: `structure` is "needs test data" until AI3-10 validation records
 *   exist. The status is AI3-02's `deriveDesignStatus` with estimated sizes, so it stays
 *   `preliminary_design` and can never reach approval here.
 *
 * Routes (all behind `features.furniture_spec`, which needs `ai_workspace`): list, create (one
 * Tatva AI call), read, update (member values) and remove, under `/workspace/projects/{id}`.
 */

const id = z.uuid();

/** The categories with a parameter list. Each is also an AI3-07 furniture concept subject. */
export const FURNITURE_SPEC_CATEGORIES = [
  'chair',
  'sofa',
  'dining_table',
  'bed',
  'wardrobe',
] as const;
export const FurnitureSpecCategory = z.enum(FURNITURE_SPEC_CATEGORIES);
export type FurnitureSpecCategory = z.infer<typeof FurnitureSpecCategory>;

export const FURNITURE_SPEC_CATEGORY_LABELS: Readonly<Record<FurnitureSpecCategory, string>> = {
  chair: 'Chair',
  sofa: 'Sofa',
  dining_table: 'Dining table',
  bed: 'Bed',
  wardrobe: 'Wardrobe',
};

export const FURNITURE_PARAMETERS = [
  'overall_width',
  'overall_depth',
  'overall_height',
  'seat_height',
  'seat_depth',
  'seat_width',
  'back_angle',
  'leg_section',
  'seat_count',
  'table_height',
  'top_thickness',
  'mattress_top_height',
  'shutter_width',
  'material_grade',
  'joint_types',
  'intended_load',
] as const;
export const FurnitureParameter = z.enum(FURNITURE_PARAMETERS);
export type FurnitureParameter = z.infer<typeof FurnitureParameter>;

/** `mm` and `deg` are whole numbers, `count` a whole number of seats, `text` the member's words. */
export const FurnitureParameterUnit = z.enum(['mm', 'deg', 'count', 'text']);
export type FurnitureParameterUnit = z.infer<typeof FurnitureParameterUnit>;

export const FURNITURE_PARAMETER_INFO: Readonly<
  Record<FurnitureParameter, { label: string; unit: FurnitureParameterUnit }>
> = {
  overall_width: { label: 'Overall width', unit: 'mm' },
  overall_depth: { label: 'Overall depth', unit: 'mm' },
  overall_height: { label: 'Overall height', unit: 'mm' },
  seat_height: { label: 'Seat height', unit: 'mm' },
  seat_depth: { label: 'Seat depth', unit: 'mm' },
  seat_width: { label: 'Seat width', unit: 'mm' },
  back_angle: { label: 'Back angle', unit: 'deg' },
  leg_section: { label: 'Leg section', unit: 'mm' },
  seat_count: { label: 'Seats', unit: 'count' },
  table_height: { label: 'Table height', unit: 'mm' },
  top_thickness: { label: 'Top thickness', unit: 'mm' },
  mattress_top_height: { label: 'Mattress top height', unit: 'mm' },
  shutter_width: { label: 'Shutter width', unit: 'mm' },
  material_grade: { label: 'Material grade', unit: 'text' },
  joint_types: { label: 'Joint types', unit: 'text' },
  intended_load: { label: 'Intended load', unit: 'text' },
};

/** What every category needs before it can be made (the "missing" list is what is not given). */
export const FURNITURE_REQUIRED_PARAMETERS: Readonly<
  Record<FurnitureSpecCategory, readonly FurnitureParameter[]>
> = {
  chair: [
    'seat_height',
    'seat_depth',
    'seat_width',
    'back_angle',
    'leg_section',
    'material_grade',
    'joint_types',
    'intended_load',
  ],
  sofa: [
    'overall_width',
    'overall_depth',
    'seat_height',
    'seat_depth',
    'seat_count',
    'material_grade',
    'joint_types',
    'intended_load',
  ],
  dining_table: [
    'overall_width',
    'overall_depth',
    'table_height',
    'top_thickness',
    'leg_section',
    'material_grade',
    'joint_types',
    'intended_load',
  ],
  bed: [
    'overall_width',
    'overall_depth',
    'mattress_top_height',
    'material_grade',
    'joint_types',
    'intended_load',
  ],
  wardrobe: [
    'overall_width',
    'overall_depth',
    'overall_height',
    'shutter_width',
    'material_grade',
    'joint_types',
    'intended_load',
  ],
};

/** The bounds a member value must sit inside to be stored (a typing check, not a design rule). */
export const FURNITURE_VALUE_BOUNDS: Readonly<
  Record<Exclude<FurnitureParameterUnit, 'text'>, { min: number; max: number }>
> = {
  mm: { min: 1, max: 10_000 },
  deg: { min: 0, max: 180 },
  count: { min: 1, max: 20 },
};

export const FURNITURE_TEXT_MAX = 120;
export const FURNITURE_BRIEF_MAX = 600;
export const FURNITURE_MAX_GIVEN = 16;
export const FURNITURE_MAX_MATERIALS = 6;
/** Specs kept per workspace project (ESTIMATE); a create past it answers 409 `LIMIT_REACHED`. */
export const FURNITURE_SPECS_PER_PROJECT = 30;

/** One value as the member types it: a whole number, or words for a `text` parameter. */
export const FurnitureGivenValue = z
  .object({
    parameter: FurnitureParameter,
    value: z.union([z.number().int(), z.string().trim().min(1).max(FURNITURE_TEXT_MAX)]),
  })
  .strict()
  .superRefine((g, ctx) => {
    const unit = FURNITURE_PARAMETER_INFO[g.parameter].unit;
    if (unit === 'text') {
      if (typeof g.value !== 'string')
        ctx.addIssue({ code: 'custom', path: ['value'], message: 'text_expected' });
      return;
    }
    const b = FURNITURE_VALUE_BOUNDS[unit];
    if (typeof g.value !== 'number' || g.value < b.min || g.value > b.max)
      ctx.addIssue({ code: 'custom', path: ['value'], message: 'number_out_of_bounds' });
  });
export type FurnitureGivenValue = z.infer<typeof FurnitureGivenValue>;

const noRepeats = (values: readonly { parameter: string }[], ctx: z.RefinementCtx) => {
  const seen = new Set<string>();
  values.forEach((v, i) => {
    if (seen.has(v.parameter))
      ctx.addIssue({ code: 'custom', path: [i, 'parameter'], message: 'repeated' });
    seen.add(v.parameter);
  });
};

/** `POST /workspace/projects/{id}/furniture-specs`: the member's words and any typed values. */
export const CreateFurnitureSpec = z
  .object({
    category: FurnitureSpecCategory,
    text: z.string().trim().max(FURNITURE_BRIEF_MAX).default(''),
    given: z.array(FurnitureGivenValue).max(FURNITURE_MAX_GIVEN).superRefine(noRepeats).default([]),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!b.text && b.given.length === 0)
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'text_or_given_required' });
    b.given.forEach((g, i) => {
      if (!FURNITURE_REQUIRED_PARAMETERS[b.category].includes(g.parameter))
        ctx.addIssue({
          code: 'custom',
          path: ['given', i, 'parameter'],
          message: 'not_in_category',
        });
    });
  });
export type CreateFurnitureSpec = z.infer<typeof CreateFurnitureSpec>;
/** What a client sends (`text` and `given` may be left out). */
export type CreateFurnitureSpecInput = z.input<typeof CreateFurnitureSpec>;

/** `PATCH .../furniture-specs/{specId}`: set (or clear with null) member values. */
export const UpdateFurnitureSpec = z
  .object({
    /** The version the member is editing; a newer one answers 409 `INVALID_STATE`. */
    version: z.number().int().min(1),
    values: z
      .array(
        z.union([
          FurnitureGivenValue,
          z.object({ parameter: FurnitureParameter, value: z.null() }).strict(),
        ]),
      )
      .min(1)
      .max(FURNITURE_MAX_GIVEN)
      .superRefine(noRepeats),
  })
  .strict();
export type UpdateFurnitureSpec = z.infer<typeof UpdateFurnitureSpec>;

/** `GET .../furniture-specs` and `GET .../furniture-specs/{specId}` take no query keys. */
export const FurnitureSpecQuery = z.object({}).strict();

// ---- The model's answer (prompt `furniture_spec` p1; seed 106 stores its JSON schema) ----------

export const FurnitureMaterialPart = z.enum([
  'frame',
  'seat',
  'back',
  'top',
  'legs',
  'upholstery',
  'carcass',
  'shutters',
  'headboard',
]);
export type FurnitureMaterialPart = z.infer<typeof FurnitureMaterialPart>;

export const FURNITURE_MATERIAL_PART_LABELS: Readonly<Record<FurnitureMaterialPart, string>> = {
  frame: 'Frame',
  seat: 'Seat',
  back: 'Back',
  top: 'Top',
  legs: 'Legs',
  upholstery: 'Upholstery',
  carcass: 'Carcass',
  shutters: 'Shutters',
  headboard: 'Headboard',
};

/**
 * What Tatva AI returns. Sizes go only in `number`; every text field is words (the shared output
 * checks refuse a measurement in text). `from_member` is the model's claim, which code checks.
 */
export const FurnitureSpecModelOutput = z
  .object({
    title: z.string().min(1).max(60),
    values: z
      .array(
        z
          .object({
            parameter: FurnitureParameter,
            number: z.number().min(0).max(10_000).nullable(),
            text: z.string().max(FURNITURE_TEXT_MAX).nullable(),
            from_member: z.boolean(),
          })
          .strict(),
      )
      .max(FURNITURE_PARAMETERS.length),
    materials: z
      .array(z.object({ part: FurnitureMaterialPart, key: z.string().min(1).max(60) }).strict())
      .max(FURNITURE_MAX_MATERIALS),
    flags: z.object({ injection_suspected: z.boolean() }).strict(),
  })
  .strict();
export type FurnitureSpecModelOutput = z.infer<typeof FurnitureSpecModelOutput>;

/** The `furniture_spec` p1 prompt row's schema (seed 106; a test keeps them equal). */
export const FURNITURE_SPEC_PROMPT_SCHEMA = z.toJSONSchema(FurnitureSpecModelOutput);

// ---- What is stored and shown ------------------------------------------------------------------

/** `specified`: the member gave it. `proposed`: Tatva AI suggested it inside a Tatva range rule. */
export const FurnitureValueOrigin = z.enum(['specified', 'proposed']);
export type FurnitureValueOrigin = z.infer<typeof FurnitureValueOrigin>;

export const FURNITURE_VALUE_ORIGIN_LABELS: Readonly<Record<FurnitureValueOrigin, string>> = {
  specified: 'You gave this',
  proposed: 'Proposed by Tatva AI',
};

/** One stored value (`furniture_specs.dims` holds the numbers, `.construction` the words). */
export const FurnitureStoredValue = z
  .object({
    parameter: FurnitureParameter,
    value: z.union([z.number().int(), z.string().min(1).max(FURNITURE_TEXT_MAX)]),
    origin: FurnitureValueOrigin,
  })
  .strict();
export type FurnitureStoredValue = z.infer<typeof FurnitureStoredValue>;

/** One stored material: the part and the id of the source row (never copied text). */
export const FurnitureStoredMaterial = z
  .object({
    part: FurnitureMaterialPart,
    source: z.enum(['knowledge', 'catalogue']),
    ref_id: id,
  })
  .strict();
export type FurnitureStoredMaterial = z.infer<typeof FurnitureStoredMaterial>;

/** A value checked against its Tatva range rule. */
export const FurnitureRangeState = z.enum(['within', 'below', 'above']);
export type FurnitureRangeState = z.infer<typeof FurnitureRangeState>;

export const FurnitureRuleRef = z
  .object({
    rule_id: z.string().min(2).max(40),
    min: z.number().nullable(),
    max: z.number().nullable(),
    basis: AiRuleBasis,
    /** True for a Tatva assumption: it warns only and is shown as "assumption". */
    assumption: z.boolean(),
    source: z.string().max(200),
  })
  .strict();
export type FurnitureRuleRef = z.infer<typeof FurnitureRuleRef>;

export const FurnitureSpecValueView = z
  .object({
    parameter: FurnitureParameter,
    label: z.string(),
    unit: FurnitureParameterUnit,
    value: z.union([z.number(), z.string()]),
    origin: FurnitureValueOrigin,
    rule: FurnitureRuleRef.nullable(),
    range: FurnitureRangeState.nullable(),
  })
  .strict();
export type FurnitureSpecValueView = z.infer<typeof FurnitureSpecValueView>;

export const FurnitureSpecMissing = z
  .object({ parameter: FurnitureParameter, label: z.string(), unit: FurnitureParameterUnit })
  .strict();
export type FurnitureSpecMissing = z.infer<typeof FurnitureSpecMissing>;

export const FurnitureSpecMaterialView = z
  .object({
    part: FurnitureMaterialPart,
    source: z.enum(['knowledge', 'catalogue']),
    ref_id: id,
    name: z.string().max(120),
    /** The knowledge card's own words (Tatva wording), or null for a catalogue finish. */
    note: z.string().max(240).nullable(),
  })
  .strict();
export type FurnitureSpecMaterialView = z.infer<typeof FurnitureSpecMaterialView>;

export const FurnitureSpecView = z
  .object({
    id,
    project_id: id,
    category: FurnitureSpecCategory,
    title: z.string().max(80),
    version: z.number().int().min(1),
    values: z.array(FurnitureSpecValueView),
    /** "Missing before it can be made": every required parameter with no value. */
    missing: z.array(FurnitureSpecMissing),
    materials: z.array(FurnitureSpecMaterialView),
    /** Always `needs_test_data` until AI3-10 validation records exist. */
    structure: z.object({ state: z.literal('needs_test_data') }).strict(),
    design_status: DesignOutputStatus,
    created_at: z.string(),
    updated_at: z.string(),
  })
  .strict();
export type FurnitureSpecView = z.infer<typeof FurnitureSpecView>;

export const FurnitureSpecList = z.object({ items: z.array(FurnitureSpecView) }).strict();
export type FurnitureSpecList = z.infer<typeof FurnitureSpecList>;

/** The member's words for a value with its unit ("450 mm", "95 degrees", "3 seats", "oak"). */
export function furnitureValueText(unit: FurnitureParameterUnit, value: number | string): string {
  if (unit === 'text') return String(value);
  if (unit === 'mm') return `${value} mm`;
  if (unit === 'deg') return `${value} degrees`;
  return `${value} ${value === 1 ? 'seat' : 'seats'}`;
}

/**
 * AI3-07's brief for a concept picture of this spec: the furniture subject, the material names
 * and the member's words as notes. Sizes are left out (a picture never carries a size).
 */
export function furnitureConceptBrief(spec: FurnitureSpecView): ConceptBrief {
  const materials = [...new Set(spec.materials.map((m) => m.name.slice(0, 40)))].slice(0, 5);
  const words = spec.values
    .filter((v) => v.unit === 'text' && v.parameter !== 'intended_load')
    .map((v) => `${v.label.toLowerCase()}: ${String(v.value)}`);
  const notes = [spec.title, ...words].join('. ').slice(0, 500);
  return {
    category: 'furniture',
    subject: spec.category,
    ...(materials.length ? { materials } : {}),
    ...(notes.trim() ? { notes } : {}),
  };
}
