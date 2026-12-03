import { z } from 'zod';

/**
 * Scenario 2 W3.01 (unreleased, version bump at merge): exact product specification. A plan's
 * room floor, wall face, ceiling or element (furniture piece) names the real product instead of a
 * colour name: a catalogue variant (maker SKU), a catalogue finish, or a sourced colour code.
 * Lines live beside the scene (`PlanRoomFinishes` stays the look on screen). Behind
 * `features.plan_specification` (404 while off). Codes come from records, never from Tatva AI text.
 *
 * Subject ids: `room_floor` and `ceiling` take the room id; `wall_face` takes
 * `<roomId>:<face_ref>` where `face_ref` is the W2.08 `<wallId>:<piece>`; `element` takes the
 * furniture id.
 */

const id = z.uuid();
const isoInstant = z.iso.datetime({ offset: false });

export const SpecSubjectKind = z.enum(['room_floor', 'wall_face', 'ceiling', 'element']);
export type SpecSubjectKind = z.infer<typeof SpecSubjectKind>;

/** The catalogue `surfaces` value a subject needs on a finish (floor finish on a wall is refused). */
export const SPEC_SUBJECT_SURFACE: Record<
  SpecSubjectKind,
  'floor' | 'wall' | 'ceiling' | 'furniture'
> = {
  room_floor: 'floor',
  wall_face: 'wall',
  ceiling: 'ceiling',
  element: 'furniture',
};

export const SpecColourSystem = z.enum(['maker', 'ral', 'ncs']);
export type SpecColourSystem = z.infer<typeof SpecColourSystem>;

/** Where a code comes from: the maker's own published shade card, or a licensed RAL or NCS table. */
export const SpecSourceKind = z.enum(['maker_published', 'licensed_table']);
export type SpecSourceKind = z.infer<typeof SpecSourceKind>;

export const SpecLineState = z.enum(['draft', 'proposed', 'locked']);
export type SpecLineState = z.infer<typeof SpecLineState>;

/**
 * Staff `POST /admin/studio/catalogue/colours`. The source is optional in the shape so a missing one
 * is answered with `SPEC_CODE_UNSOURCED` (422), never stored: see `colourSourceProblem`.
 */
export const SpecColourIn = z
  .object({
    maker_id: id,
    system: SpecColourSystem,
    code: z.string().trim().min(1).max(40),
    name: z.string().trim().min(1).max(120),
    base: z.string().trim().min(1).max(60).optional(),
    sheen: z.string().trim().min(1).max(40).optional(),
    source_kind: SpecSourceKind.optional(),
    source_ref: z.string().trim().max(300).optional(),
  })
  .strict();
export type SpecColourIn = z.infer<typeof SpecColourIn>;

/** Null when the colour carries a usable source; else the reason it is refused. Every system needs
 * one (a maker shade code is sourced by the maker's card; RAL and NCS by a licensed table). */
export function colourSourceProblem(
  c: Pick<SpecColourIn, 'system' | 'source_kind' | 'source_ref'>,
): 'SPEC_CODE_UNSOURCED' | null {
  if (!c.source_kind || !c.source_ref || c.source_ref.trim().length < 3)
    return 'SPEC_CODE_UNSOURCED';
  return null;
}

export const SpecColour = z
  .object({
    id,
    maker_id: id,
    maker: z.string(),
    system: SpecColourSystem,
    code: z.string(),
    name: z.string(),
    base: z.string().nullable(),
    sheen: z.string().nullable(),
    source_kind: SpecSourceKind,
    source_ref: z.string(),
  })
  .strict();
export type SpecColour = z.infer<typeof SpecColour>;

export const SpecColourList = z.object({ items: z.array(SpecColour).max(500) }).strict();
export type SpecColourList = z.infer<typeof SpecColourList>;

/** `?maker_id=&system=` for the staff list. */
export const SpecColourQuery = z
  .object({ maker_id: id.optional(), system: SpecColourSystem.optional() })
  .strict();
export type SpecColourQuery = z.infer<typeof SpecColourQuery>;

/**
 * `PUT /plans/:id/specification/lines/:lineId`: create or replace one line that is not locked.
 * Exactly one of `variant_id`, `finish_id`, `colour_id`. Replacing an existing line needs the
 * `updated_at` it was read with (`expected_updated_at`), else `SPEC_STALE` (409).
 */
export const SpecificationLineIn = z
  .object({
    subject_kind: SpecSubjectKind,
    subject_id: z.string().min(1).max(120),
    variant_id: id.optional(),
    finish_id: id.optional(),
    colour_id: id.optional(),
    requires_exact: z.boolean(),
    sheen: z.string().trim().min(1).max(40).optional(),
    coats: z.number().int().min(1).max(9).optional(),
    notes: z.string().trim().min(1).max(500).optional(),
    state: z.enum(['draft', 'proposed']),
    expected_updated_at: isoInstant.optional(),
  })
  .strict()
  .refine((b) => [b.variant_id, b.finish_id, b.colour_id].filter(Boolean).length === 1, {
    message: 'Name exactly one product: a variant, a finish or a colour',
    path: ['variant_id'],
  });
export type SpecificationLineIn = z.infer<typeof SpecificationLineIn>;

/** What the line names, read from the catalogue records (never from model text). */
export const SpecProduct = z
  .object({
    kind: z.enum(['variant', 'finish', 'colour']),
    maker: z.string().nullable(),
    /** The maker's shade code, or the variant's own code. */
    code: z.string().nullable(),
    /** `catalogue_variants.maker_sku` when the supplier gave one. */
    sku: z.string().nullable(),
    name: z.string(),
    /** The finish label (`catalogue_finishes.label`) for a finish line, or the colour system. */
    finish: z.string().nullable(),
    family: z.string().nullable(),
    size_mm: z
      .object({ width: z.number().int(), depth: z.number().int(), height: z.number().int() })
      .strict()
      .nullable(),
    sheen: z.string().nullable(),
    /** "maker_published: Shade card 2026, page 4"; null for a variant or finish. */
    source: z.string().nullable(),
    /** The variant or its product was retired after the line was saved: the line keeps its code. */
    retired: z.boolean(),
  })
  .strict();
export type SpecProduct = z.infer<typeof SpecProduct>;

/**
 * Scenario 2 W3.02: the sample state of a line, from its newest sample. `none` (no sample asked),
 * `requested` (waiting for its photo), `recorded` (waiting for the homeowner), `approved` (the
 * homeowner approved this exact line; it can lock), `rejected` (a new sample is needed).
 */
export const SpecSampleState = z.enum(['none', 'requested', 'recorded', 'approved', 'rejected']);
export type SpecSampleState = z.infer<typeof SpecSampleState>;

export const SpecSample = z
  .object({
    id,
    line_id: id,
    state: SpecSampleState.exclude(['none']),
    requested_at: isoInstant,
    recorded_at: isoInstant.nullable(),
    note: z.string().nullable(),
    batch_ref: z.string().nullable(),
    /** A five-minute signed link to the photo for the plan's members (web). */
    photo_url: z.string().nullable(),
    /** The same photo on this API (`/files/{id}/content?...`), signed, for the phone. */
    photo_path: z.string().nullable(),
    /** The line changed after this sample was recorded: it can no longer be approved. */
    stale: z.boolean(),
    reject_reason: z.string().nullable(),
    /** The decision row in the shared approvals record, when there is one. */
    approval: z
      .object({
        id,
        decision: z.enum(['approved', 'rejected']),
        approver_name: z.string(),
        decided_at: isoInstant,
        content_hash: z.string(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type SpecSample = z.infer<typeof SpecSample>;

/**
 * `PUT /plans/:id/specification/lines/:lineId/samples/:sampleId/record`: the photo (a `spec_sample`
 * file the caller uploaded) and an optional note and batch reference. Sending the same file again
 * answers the recorded sample (a retry after a weak network); a different file is
 * `SAMPLE_ALREADY_RECORDED`.
 */
export const SpecSampleRecordIn = z
  .object({
    file_id: id,
    note: z.string().trim().min(1).max(300).optional(),
    batch_ref: z.string().trim().min(1).max(60).optional(),
  })
  .strict();
export type SpecSampleRecordIn = z.infer<typeof SpecSampleRecordIn>;

export const SpecificationLine = z
  .object({
    id,
    plan_id: id,
    subject_kind: SpecSubjectKind,
    subject_id: z.string(),
    /** The room the subject is in (null for an element or an orphaned subject). */
    room_id: z.string().nullable(),
    /** The subject no longer exists in the plan's current version: kept, never deleted. */
    orphan: z.boolean(),
    state: SpecLineState,
    requires_exact: z.boolean(),
    sheen: z.string().nullable(),
    coats: z.number().int().nullable(),
    notes: z.string().nullable(),
    proposed_at_version: z.number().int().nullable(),
    locked_at_version: z.number().int().nullable(),
    product: SpecProduct,
    /** The earliest as-of date of the variant's availability rows, with the best status. */
    availability: z
      .object({ status: z.string(), as_of: z.string(), cities: z.number().int() })
      .strict()
      .nullable(),
    updated_at: isoInstant,
    /** W3.02: the line's sample state and its newest sample. */
    sample_state: SpecSampleState,
    sample: SpecSample.nullable(),
  })
  .strict();
export type SpecificationLine = z.infer<typeof SpecificationLine>;

/** A surface or element of the current version a line may name (W2.08 surface model). */
export const SpecSubject = z
  .object({
    kind: SpecSubjectKind,
    id: z.string(),
    room_id: z.string().nullable(),
    label: z.string(),
  })
  .strict();
export type SpecSubject = z.infer<typeof SpecSubject>;

export const SpecificationList = z
  .object({
    current_version: z.number().int().min(1),
    /** W3.02: the home project the plan is filed in (samples need one), and what the caller may do. */
    project_id: id.nullable(),
    can_write: z.boolean(),
    /** The caller owns the home project: they alone decide on samples. */
    can_decide_samples: z.boolean(),
    lines: z.array(SpecificationLine).max(1000),
    /** The subjects of the current version, for the picker and the room names. */
    subjects: z.array(SpecSubject).max(2000),
  })
  .strict();
export type SpecificationList = z.infer<typeof SpecificationList>;

/** `GET /plans/:id/specification/options?subject_kind=`: what a line may name for that surface. */
export const SpecOptionsQuery = z.object({ subject_kind: SpecSubjectKind }).strict();
export type SpecOptionsQuery = z.infer<typeof SpecOptionsQuery>;

export const SpecOptions = z
  .object({
    /** Finishes whose `surfaces` include the subject's surface. */
    finishes: z
      .array(
        z
          .object({ id, label: z.string(), family: z.string(), sheen: z.string().nullable() })
          .strict(),
      )
      .max(500),
    /** Sourced colour codes (every stored code has a source). */
    colours: z.array(SpecColour).max(500),
    /** Active catalogue variants, with the maker SKU when the supplier gave one. */
    variants: z
      .array(
        z
          .object({
            id,
            maker: z.string(),
            name: z.string(),
            code: z.string(),
            sku: z.string().nullable(),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();
export type SpecOptions = z.infer<typeof SpecOptions>;

/** The schedule CSV columns, in order (`GET /plans/:id/specification.csv`). */
export const SPEC_CSV_COLUMNS = [
  'Room',
  'Surface',
  'Subject',
  'Maker',
  'Code',
  'SKU',
  'Product',
  'Finish',
  'Size (mm)',
  'Sheen',
  'Coats',
  'Source',
  'State',
  'Notes',
  'Warning',
] as const;
