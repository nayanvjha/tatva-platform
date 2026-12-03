import { z } from 'zod';
import { CabinetModuleKind, PlanCabinetRun, PlanFinding, PlanLimits } from './plan';

/**
 * Scenario 2 W3.03 (unreleased, version bump at merge): modular kitchen cabinets. The runs live in
 * the plan scene (`PlanScene.cabinet_runs`); everything below is computed from the scene by the
 * pure `@tatva/design` modules package on every read, never stored. Behind `features.plan_modules`
 * (404 while off). Sizes are integer millimetres. Tatva AI never sets a module width, a dimension
 * or a check result. No machine code, toolpaths or nesting (D-RM-06).
 *
 * Findings reuse `PlanFinding`: `CAB-*` rule ids, `error` blocks a run (its state stays `draft`),
 * `warning` and `info` do not. Engineering notes (shelf span) say "Needs professional review".
 */

const version = z.coerce.number().int().min(1);

export const CabinetRunState = z.enum(['draft', 'checked']);
export type CabinetRunState = z.infer<typeof CabinetRunState>;

export const CabinetRunView = z
  .object({
    run: PlanCabinetRun,
    /** `checked` when no `error` finding names the run. */
    state: CabinetRunState,
    /** The sum of the module widths equals the run length. */
    closed: z.boolean(),
    modules_mm: z.number().int(),
    /** The wall is gone or on another level: the run is kept and named in an orphan finding. */
    orphan: z.boolean(),
  })
  .strict();
export type CabinetRunView = z.infer<typeof CabinetRunView>;

export const CabinetScheduleRow = z
  .object({
    run_id: z.string(),
    module_id: z.string(),
    /** 1-based position along the run. */
    position: z.number().int().min(1),
    kind: CabinetModuleKind,
    label: z.string(),
    width_mm: z.number().int(),
    height_mm: z.number().int(),
    depth_mm: z.number().int(),
    /** Above the floor (mm): 0 for floor units, the wall-unit bottom for wall units. */
    bottom_mm: z.number().int(),
    /** W3.04: a wardrobe section's usable inside, as text ("hanging 1,452 mm high, 548 mm deep"). */
    inner: z.string().nullable().optional(),
    material: z.string(),
    finish: z.string().nullable(),
  })
  .strict();
export type CabinetScheduleRow = z.infer<typeof CabinetScheduleRow>;

/** Which edges carry edge banding: the two length edges and the two width edges. */
export const CabinetEdges = z
  .object({ l1: z.boolean(), l2: z.boolean(), w1: z.boolean(), w2: z.boolean() })
  .strict();
export type CabinetEdges = z.infer<typeof CabinetEdges>;

export const CabinetPart = z
  .object({
    run_id: z.string(),
    module_id: z.string(),
    name: z.string(),
    material: z.string(),
    thickness_mm: z.number().int(),
    /** Along the grain when there is one; length is never shorter than width otherwise. */
    length_mm: z.number().int(),
    width_mm: z.number().int(),
    quantity: z.number().int().min(1),
    grain: z.enum(['length', 'none']),
    edges: CabinetEdges,
  })
  .strict();
export type CabinetPart = z.infer<typeof CabinetPart>;

export const CabinetHardwareLine = z
  .object({
    item: z.enum([
      'hinge',
      'drawer_channel',
      'handle',
      'leg',
      'wall_hanger',
      'sliding_track',
      'hanging_rail',
    ]),
    description: z.string(),
    quantity: z.number().int().min(1),
    /** A catalogue maker SKU when one is linked; null today (no hardware rows in the catalogue). */
    maker_sku: z.string().nullable(),
  })
  .strict();
export type CabinetHardwareLine = z.infer<typeof CabinetHardwareLine>;

export const CabinetSheetCount = z
  .object({
    material: z.string(),
    thickness_mm: z.number().int(),
    parts_area_m2: z.number(),
    sheets: z.number().int(),
    /** How the count was made (sheet size and yield are Tatva assumptions until D-RM-07). */
    basis: z.string(),
  })
  .strict();
export type CabinetSheetCount = z.infer<typeof CabinetSheetCount>;

export const CabinetsView = z
  .object({
    plan_id: z.uuid(),
    version: z.number().int().min(1),
    runs: z.array(CabinetRunView),
    findings: z.array(PlanFinding),
    schedule: z.array(CabinetScheduleRow),
    parts: z.array(CabinetPart),
    hardware: z.array(CabinetHardwareLine),
    sheets: z.array(CabinetSheetCount),
  })
  .strict();
export type CabinetsView = z.infer<typeof CabinetsView>;

export const CabinetsQuery = z
  .object({
    version: version.optional(),
    /** W3.04: only the runs of one family (the cut list for the wardrobe alone). */
    family: z.enum(['kitchen', 'wardrobe']).optional(),
  })
  .strict();
export type CabinetsQuery = z.infer<typeof CabinetsQuery>;

/** PUT: replaces every run; saved as a new plan version (409 when `base_version` is not current). */
export const SaveCabinets = z
  .object({
    base_version: z.number().int().min(1),
    runs: z.array(PlanCabinetRun).max(PlanLimits.cabinet_runs),
  })
  .strict();
export type SaveCabinets = z.infer<typeof SaveCabinets>;

/** POST fill: proposes modules for one run against a saved version; nothing is saved. */
export const FillCabinetRun = z
  .object({ version: z.number().int().min(1).optional(), run: PlanCabinetRun })
  .strict();
export type FillCabinetRun = z.infer<typeof FillCabinetRun>;

export const FillCabinetResult = z
  .object({ run: PlanCabinetRun, findings: z.array(PlanFinding), closed: z.boolean() })
  .strict();
export type FillCabinetResult = z.infer<typeof FillCabinetResult>;

export const CreateCabinetScheduleExport = z
  .object({ version: z.number().int().min(1).optional() })
  .strict();
export type CreateCabinetScheduleExport = z.infer<typeof CreateCabinetScheduleExport>;

/** The Tatva generic cut list columns (a named supplier's format follows D-RM-07). */
export const CUT_LIST_COLUMNS = [
  'run',
  'module',
  'part',
  'material',
  'thickness_mm',
  'length_mm',
  'width_mm',
  'quantity',
  'grain',
  'edge_l1',
  'edge_l2',
  'edge_w1',
  'edge_w2',
] as const;

export const HARDWARE_CSV_COLUMNS = ['item', 'description', 'quantity', 'maker_sku'] as const;
