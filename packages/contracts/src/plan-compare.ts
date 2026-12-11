import { z } from './zod';
import { PartFamily, PlanStatusStep } from './plan';
import { PartDiffRow } from './plan-parts';

/**
 * AHS-P03.6: what changed in one modelled piece between two plans, by furniture id.
 * `added_spec`: the piece has a part spec only in the later plan (the piece or its spec is new);
 * `removed_spec`: only in the earlier one; `changed`: both have one and they differ by value.
 * `rows` are `diffPartSpecs` rows, so the compare view, the apply answer and a preview agree.
 * `spec_hash_*` are the content addresses (`specHash`) a cached picture or model is keyed by, so a
 * later step can mark a picture made from an older spec stale; null on the side without a spec,
 * and null when the caller did not compute them.
 */
export const PlanPartComparison = z
  .object({
    object_id: z.string(),
    /** The piece's own label (the plan's furniture label), for the compare view. */
    label: z.string(),
    change: z.enum(['added_spec', 'removed_spec', 'changed']),
    family_before: PartFamily.nullable(),
    family_after: PartFamily.nullable(),
    family_version_before: z.string().nullable(),
    family_version_after: z.string().nullable(),
    spec_hash_before: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    spec_hash_after: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    rows: z.array(PartDiffRow),
  })
  .strict();
export type PlanPartComparison = z.infer<typeof PlanPartComparison>;

const ComparedRoom = z
  .object({ id: z.string(), name: z.string(), level_id: z.string(), area_mm2: z.number() })
  .strict();

/**
 * DS-011 (0.95.0): what changed between two plans, rooms matched by id. Areas are the engine's
 * own net areas (the Quantities panel's numbers). Moved here from `plan.ts` by AHS-P03.6.
 */
export const PlanComparison = z
  .object({
    rooms: z
      .object({
        added: z.array(ComparedRoom),
        removed: z.array(ComparedRoom),
        resized: z.array(
          z
            .object({
              id: z.string(),
              name: z.string(),
              level_id: z.string(),
              area_before_mm2: z.number(),
              area_after_mm2: z.number(),
              least_width_before_mm: z.number(),
              least_width_after_mm: z.number(),
            })
            .strict(),
        ),
        renamed: z.array(
          z.object({ id: z.string(), before: z.string(), after: z.string() }).strict(),
        ),
      })
      .strict(),
    totals: z
      .object({
        rooms_before: z.number().int(),
        rooms_after: z.number().int(),
        area_before_mm2: z.number(),
        area_after_mm2: z.number(),
        wall_length_before_mm: z.number(),
        wall_length_after_mm: z.number(),
      })
      .strict(),
    checks: z
      .object({
        only_before: z.array(z.object({ rule_id: z.string(), target: z.string() }).strict()),
        only_after: z.array(z.object({ rule_id: z.string(), target: z.string() }).strict()),
        unchanged: z.number().int(),
      })
      .strict(),
    status_before: PlanStatusStep.nullable(),
    status_after: PlanStatusStep.nullable(),
    /**
     * AHS-P03.6 (additive): the modelled pieces that changed, sorted by `object_id`.
     * Absent when neither plan has a part spec, and left out by the API while `part_model` is off.
     */
    parts: z.array(PlanPartComparison).optional(),
  })
  .strict();
export type PlanComparison = z.infer<typeof PlanComparison>;
