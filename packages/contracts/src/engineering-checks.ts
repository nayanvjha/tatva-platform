import { z } from './zod';
import { DesignOutputStatus } from './design-status';

/**
 * AI3-10 (TATVA-DOCS/43-TATVA-AI-3; 42/05 sections 3, 5 and 6): engineering validation records.
 *
 * `POST /workspace/projects/:id/validate` runs Tatva's rule checks (layer 3) and closed-form
 * indicators (layer 4) in code and writes one append-only record per check: the inputs, where each
 * input came from, the method and its version, the code version and the result. Nothing here is a
 * test or a certificate. Every method is `draft` until an engineer approves it (D-AI2-08), and
 * while a method is draft its records are shown as an "indicator" and never lift a design's status.
 *
 * Every input carries a source. A missing input makes the record `incomplete`. An input that is only
 * an estimate (a size read from a concept picture) or a Tatva AI proposal can show a problem but can
 * never show that a check is within its limit: the record is then `incomplete` too.
 */

/** The methods library (`validation_methods`, seed 107). All `draft` today. */
export const ENGINEERING_METHOD_IDS = [
  'beam.ss.udl',
  'storage.tip.ratio',
  'chair.base.overhang',
  'rules.scene',
  'rules.furniture',
] as const;
export const EngineeringMethodId = z.enum(ENGINEERING_METHOD_IDS);
export type EngineeringMethodId = z.infer<typeof EngineeringMethodId>;

/** The version of each method the code runs (a record stores it; `validation_methods` holds it). */
export const ENGINEERING_METHOD_VERSIONS: Readonly<Record<EngineeringMethodId, string>> = {
  'beam.ss.udl': '1',
  'storage.tip.ratio': '1',
  'chair.base.overhang': '1',
  'rules.scene': '1',
  'rules.furniture': '1',
};

export const EngineeringMethodStatus = z.enum(['draft', 'approved', 'retired']);
export type EngineeringMethodStatus = z.infer<typeof EngineeringMethodStatus>;

/** `pass` means within the method's limit; while the method is draft it is shown as an indicator. */
export const EngineeringCheckStatus = z.enum(['pass', 'fail', 'incomplete']);
export type EngineeringCheckStatus = z.infer<typeof EngineeringCheckStatus>;

/**
 * Where an input came from. `measured` (site verified), `member` (typed by the member),
 * `catalogue` (one catalogue size), `template` (a Tatva library template size) and `method` (a value
 * the method states, with its document reference) count as sources. `estimate` (read from a concept
 * picture) and `proposal` (suggested by Tatva AI) do not: they can show a problem, never a pass.
 */
export const EngineeringInputSource = z.enum([
  'measured',
  'member',
  'catalogue',
  'template',
  'method',
  'estimate',
  'proposal',
]);
export type EngineeringInputSource = z.infer<typeof EngineeringInputSource>;

/** Sources that can support a pass. */
export const ENGINEERING_SOURCED: readonly EngineeringInputSource[] = [
  'measured',
  'member',
  'catalogue',
  'template',
  'method',
];

export const EngineeringSubjectKind = z.enum([
  'room',
  'room_piece',
  'furniture_spec',
  'member_item',
]);
export type EngineeringSubjectKind = z.infer<typeof EngineeringSubjectKind>;

export const EngineeringInputUnit = z.enum([
  'mm',
  'deg',
  'count',
  'mpa',
  'n',
  'n_per_mm2',
  'kg',
  'ratio',
  'text',
]);
export type EngineeringInputUnit = z.infer<typeof EngineeringInputUnit>;

/** One input of a record, with its source (null source: missing). */
export const EngineeringInput = z
  .object({
    key: z.string().min(1).max(40),
    label: z.string().min(1).max(80),
    value: z.union([z.number(), z.string().max(80)]).nullable(),
    unit: EngineeringInputUnit,
    source: EngineeringInputSource.nullable(),
    /** The document or row the value comes from ("TATVA-DOCS/27 doc 07 section 4.3"). */
    ref: z.string().max(200).nullable(),
  })
  .strict();
export type EngineeringInput = z.infer<typeof EngineeringInput>;

/** A rule finding a layer 3 record carries (from the scene validator or the furniture check). */
export const EngineeringRuleFinding = z
  .object({
    rule_id: z.string().max(40),
    severity: z.enum(['error', 'warning', 'info']),
    message: z.string().max(400),
  })
  .strict();
export type EngineeringRuleFinding = z.infer<typeof EngineeringRuleFinding>;

export const EngineeringResult = z
  .object({
    /** The computed figure (a sag in mm, a height-to-depth ratio, an overhang in mm), or null. */
    value: z.number().nullable(),
    /** The method's limit for that figure, or null. */
    limit: z.number().nullable(),
    unit: z.enum(['mm', 'ratio', 'count']).nullable(),
    /** The formula with the numbers put in, so the figure can be traced. */
    formula: z.string().max(400).nullable(),
    /** Plain words about what the figure means (Tatva wording, never a safety claim). */
    note: z.string().max(400),
    findings: z.array(EngineeringRuleFinding).max(60),
  })
  .strict();
export type EngineeringResult = z.infer<typeof EngineeringResult>;

const id = z.uuid();

/** One stored record as the Checks panel shows it. */
export const EngineeringCheckRecord = z
  .object({
    id,
    run_id: id,
    subject_kind: EngineeringSubjectKind,
    /** The room design, furniture spec or null (a room piece names its room; a member item none). */
    subject_id: id.nullable(),
    /** The piece id or item label within the subject. */
    subject_ref: z.string().max(80).nullable(),
    subject_label: z.string().max(80),
    subject_version: z.number().int().min(0).nullable(),
    layer: z.union([z.literal(3), z.literal(4)]),
    method_id: EngineeringMethodId,
    method_version: z.string().max(20),
    method_status: EngineeringMethodStatus,
    code_version: z.string().max(60),
    status: EngineeringCheckStatus,
    /** The case needs a qualified engineer whatever the figure says. */
    needs_engineer: z.boolean(),
    inputs: z.array(EngineeringInput).max(20),
    /** The labels of the inputs that are missing or not sourced. */
    missing: z.array(z.string().max(80)).max(20),
    result: EngineeringResult,
    created_at: z.string(),
  })
  .strict();
export type EngineeringCheckRecord = z.infer<typeof EngineeringCheckRecord>;

export const EngineeringCheckRun = z
  .object({
    run_id: id,
    created_at: z.string(),
    records: z.array(EngineeringCheckRecord).max(80),
    summary: z
      .object({
        pass: z.number().int().min(0),
        fail: z.number().int().min(0),
        incomplete: z.number().int().min(0),
        needs_engineer: z.number().int().min(0),
      })
      .strict(),
    /** The room made from this project that was checked, and its version, or null. */
    room: z
      .object({ design_project_id: id, version: z.number().int().min(1) })
      .strict()
      .nullable(),
    /**
     * The room's status with these records and its recorded approvals. Draft methods never count as
     * a Tatva check pass, so this never reads "Checked by Tatva" from indicators alone.
     */
    design_status: DesignOutputStatus,
  })
  .strict();
export type EngineeringCheckRun = z.infer<typeof EngineeringCheckRun>;

/** `GET /workspace/projects/:id/validation`: the newest run, or null before the first. */
export const EngineeringCheckLatest = z.object({ run: EngineeringCheckRun.nullable() }).strict();
export type EngineeringCheckLatest = z.infer<typeof EngineeringCheckLatest>;

export const EngineeringCheckQuery = z.object({}).strict();

// ---- What the member can add to a check -----------------------------------------------------------

/** Board materials the shelf indicator has a sourced stiffness for (TATVA-DOCS/27 doc 07 4.2). */
export const ShelfMaterial = z.enum([
  'plywood_mr',
  'plywood_bwr',
  'mdf',
  'teak',
  'rubberwood',
  'sheesham',
]);
export type ShelfMaterial = z.infer<typeof ShelfMaterial>;

export const SHELF_MATERIAL_LABELS: Readonly<Record<ShelfMaterial, string>> = {
  plywood_mr: 'Plywood (MR grade)',
  plywood_bwr: 'Plywood (BWR grade)',
  mdf: 'MDF',
  teak: 'Solid teak',
  rubberwood: 'Solid rubberwood',
  sheesham: 'Solid sheesham',
};

/** How the shelf is held: on supports at both ends, or floating (hidden fixings into the wall). */
export const ShelfMounting = z.enum(['both_ends', 'floating']);
export type ShelfMounting = z.infer<typeof ShelfMounting>;

const label = z.string().trim().min(1).max(60);
const mmInt = (min: number, max: number) => z.number().int().min(min).max(max);

export const ShelfCheckItem = z
  .object({
    kind: z.literal('shelf'),
    label: label.optional(),
    span_mm: mmInt(100, 6_000),
    thickness_mm: mmInt(3, 100),
    material: ShelfMaterial,
    /** Only books today: it is the one shelf load with a written source (doc 07 section 4.3). */
    load: z.literal('books'),
    mounting: ShelfMounting,
  })
  .strict();

export const StorageCheckItem = z
  .object({
    kind: z.literal('storage'),
    label: label.optional(),
    height_mm: mmInt(100, 4_000),
    depth_mm: mmInt(100, 2_000),
  })
  .strict();

export const ChairCheckItem = z
  .object({
    kind: z.literal('chair'),
    label: label.optional(),
    seat_width_mm: mmInt(200, 2_000),
    seat_depth_mm: mmInt(200, 1_200),
    /** Outside to outside of the feet, side to side and front to back. */
    base_width_mm: mmInt(100, 2_000),
    base_depth_mm: mmInt(100, 1_200),
    mass_kg: z.number().min(0.5).max(200).optional(),
  })
  .strict();

export const MemberCheckItem = z.discriminatedUnion('kind', [
  ShelfCheckItem,
  StorageCheckItem,
  ChairCheckItem,
]);
export type MemberCheckItem = z.infer<typeof MemberCheckItem>;

/** `POST /workspace/projects/:id/validate`. With no items it checks the room and furniture specs. */
export const ValidateProjectRequest = z
  .object({ items: z.array(MemberCheckItem).max(10).optional() })
  .strict();
export type ValidateProjectRequest = z.infer<typeof ValidateProjectRequest>;

// ---- Who may record a production approval ---------------------------------------------------------

/**
 * `validation.production_approvers` (seed 107): who may record a `structural` or `construction`
 * scoped approval. `nobody` by seed: the approval wording for those scopes needs counsel (B-14) and
 * no engineer credential is checked today, so the founder switches it.
 */
export const ProductionApprovalPolicy = z.enum(['nobody', 'verified_with_checked_registration']);
export type ProductionApprovalPolicy = z.infer<typeof ProductionApprovalPolicy>;
export const ProductionApproversSetting = z.object({ policy: ProductionApprovalPolicy }).strict();
export type ProductionApproversSetting = z.infer<typeof ProductionApproversSetting>;

// ---- Words the member reads -----------------------------------------------------------------------

/** Status words. Never "passes" or "safe" while methods are draft (B-13). */
export const ENGINEERING_STATUS_LABELS: Readonly<Record<EngineeringCheckStatus, string>> = {
  pass: 'Indicator: within the Tatva limit',
  fail: 'Indicator: over the Tatva limit',
  incomplete: 'Missing data',
};

export const ENGINEERING_NEEDS_ENGINEER = 'Needs an engineer';

/** The line under every record while its method is draft. */
export const ENGINEERING_INDICATOR_NOTE =
  'An indicator, not a test. Tatva checks never certify a design. Only a qualified professional can approve it.';

export const ENGINEERING_SOURCE_LABELS: Readonly<Record<EngineeringInputSource, string>> = {
  measured: 'Measured on site',
  member: 'You gave this',
  catalogue: 'Catalogue size',
  template: 'Tatva template size',
  method: 'Tatva method value',
  estimate: 'Estimate from a picture',
  proposal: 'Proposed by Tatva AI',
};
