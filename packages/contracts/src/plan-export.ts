import { z } from 'zod';
import { PlanId } from './plan';

/**
 * DS-063 (0.69.0, version set at merge): drawing sheets made on the server (J-39, worker job
 * `j39-plan-sheets` on the `exports` queue), modelled on the board PDF (J-25, `canvas.ts`). A member
 * asks for a saved plan version as one PDF in A4 or A3 landscape; the API answers with a
 * `PlanExport` whose `stage` is the real step the worker is on (D-DS-254), and a short-lived signed
 * link once it is ready. The file is deleted after delivery (D-DS-252). DS-064 widens `kind`.
 */

const id = z.uuid();
const isoInstant = z.iso.datetime({ offset: false });

/** `features.plan_sheets` (seed 036, D-DS-253): the switch, the link life and the sweep age. */
export const PlanSheetsSetting = z
  .object({
    enabled: z.boolean(),
    url_ttl_seconds: z.number().int().min(60).max(3600),
    sweep_after_minutes: z.number().int().min(5).max(1440),
  })
  .strict();
export type PlanSheetsSetting = z.infer<typeof PlanSheetsSetting>;

/** ISO 216 A4 and A3, both landscape (D-DS-250). */
export const PlanSheetPaper = z.enum(['A4', 'A3']);
export type PlanSheetPaper = z.infer<typeof PlanSheetPaper>;

/** Which schedules to print. Notes and disclaimers are always printed and cannot be switched off. */
export const PlanSheetSchedules = z
  .object({
    doors: z.boolean(),
    windows: z.boolean(),
    furniture: z.boolean(),
    materials: z.boolean(),
    /** Scenario 2 W2.08: the finish schedule with the area of each surface (off when absent). */
    finishes: z.boolean().optional(),
  })
  .strict();
export type PlanSheetSchedules = z.infer<typeof PlanSheetSchedules>;

/** The most levels a request may name (the plan limit is the real bound; this caps the body). */
export const PLAN_SHEETS_MAX_LEVELS = 10;

/** `POST /plans/:id/exports/sheets`. `version` absent: the plan's current version. `levels`
 * absent: every level. */
export const CreatePlanSheets = z
  .object({
    version: z.number().int().min(1).optional(),
    paper: PlanSheetPaper,
    levels: z.array(PlanId).min(1).max(PLAN_SHEETS_MAX_LEVELS).optional(),
    schedules: PlanSheetSchedules,
  })
  .strict()
  .refine((b) => !b.levels || new Set(b.levels).size === b.levels.length, {
    message: 'A level is named twice',
    path: ['levels'],
  });
export type CreatePlanSheets = z.infer<typeof CreatePlanSheets>;

/**
 * SI-006 (0.130.0): `spatial_snapshot`, the one-page Spatial Snapshot PDF made on the server.
 * AHS-P03.5: `part_glb` and `step_draft`, one furniture piece with a part spec (`PartExportKind`).
 */
export const PlanExportKind = z.enum([
  'sheets',
  'spatial_snapshot',
  'a3_set',
  'cabinet_schedule',
  'part_glb',
  'step_draft',
]);
export type PlanExportKind = z.infer<typeof PlanExportKind>;

/**
 * AHS-P03.5: the two exports of one piece. `part_glb` is the piece's built 3D preview with one
 * node per part; `step_draft` is the same checked geometry as a triangulated STEP solid per part.
 */
export const PartExportKind = z.enum(['part_glb', 'step_draft']);
export type PartExportKind = z.infer<typeof PartExportKind>;

/**
 * AHS-P03.5: the honest label of each piece export. It is written into the file (the GLB
 * `asset.extras`, the STEP header `FILE_DESCRIPTION`), into the download file name, into the
 * `PlanExport` response and next to the option on screen. Neither is ever said the other way round.
 */
export const PART_EXPORT_LABELS: Readonly<Record<PartExportKind, string>> = {
  part_glb: 'Geometry preview, not manufacturing-ready',
  step_draft: 'Draft solid, not engineering-approved',
};

/** AHS-P03.5: the file extension and media type of each piece export. */
export const PART_EXPORT_FILES: Readonly<Record<PartExportKind, { ext: string; mime: string }>> = {
  part_glb: { ext: 'glb', mime: 'model/gltf-binary' },
  step_draft: { ext: 'step', mime: 'model/step' },
};

/**
 * AHS-P03.5: "piece-desk_1-v3 Draft solid, not engineering-approved.step". Built by code from the
 * piece id and the version only (never from member text such as the plan title), with the label.
 */
export function partExportFileName(kind: PartExportKind, objectId: string, version: number) {
  return `piece-${objectId}-v${version} ${PART_EXPORT_LABELS[kind]}.${PART_EXPORT_FILES[kind].ext}`;
}

/**
 * AHS-P03.5: `POST /plans/:id/exports/part`. One piece (`object_id`, a furniture id holding a part
 * spec) at one saved version. The file is made from the piece's built and checked 3D preview, never
 * built here: with no finished preview the request answers `EXPORT_NOT_READY`.
 */
export const CreatePartExport = z
  .object({
    kind: PartExportKind,
    version: z.number().int().min(1),
    object_id: PlanId,
  })
  .strict();
export type CreatePartExport = z.infer<typeof CreatePartExport>;

/**
 * SI-006 (0.130.0): `POST /plans/:id/exports/spatial-snapshot`. `version` absent: the plan's
 * current version. The PDF is the same one-page Snapshot the plan studio downloads in the browser,
 * rendered by the worker and kept as a short-lived private file (needs storage).
 */
export const CreateSpatialSnapshot = z
  .object({ version: z.number().int().min(1).optional() })
  .strict();
export type CreateSpatialSnapshot = z.infer<typeof CreateSpatialSnapshot>;

/**
 * Scenario 2 W2.10: which parts of the combined A3 drawing set to draw. The cover, the sheet index
 * and the one revision table are always printed. A part with nothing to draw (no section lines, for
 * example) is left out with a note on the index. All false is refused with `A3_SET_EMPTY` (422).
 */
export const A3SetInclude = z
  .object({
    plans: z.boolean(),
    elevations: z.boolean(),
    sections: z.boolean(),
    rcp: z.boolean(),
    schedules: z.boolean(),
  })
  .strict();
export type A3SetInclude = z.infer<typeof A3SetInclude>;

/**
 * Scenario 2 W2.10: `POST /plans/:id/exports/a3-set`. `version` absent: the plan's current version.
 * `issue_id`: a W1.09 drawing issue of that same version, whose revision letter and approval state
 * the set prints (another version's issue is refused with `ISSUE_NOT_FOR_VERSION`, 422). Absent: the
 * set prints "Not issued" and the plan's earlier issues in its revision table.
 */
export const CreateA3Set = z
  .object({
    version: z.number().int().min(1).optional(),
    issue_id: id.optional(),
    include: A3SetInclude,
  })
  .strict();
export type CreateA3Set = z.infer<typeof CreateA3Set>;

export const PlanExportStatus = z.enum(['queued', 'preparing', 'ready', 'failed', 'cancelled']);
export type PlanExportStatus = z.infer<typeof PlanExportStatus>;

/** The real steps, in order (D-DS-254). The web shows words for these, never a percentage. */
export const PlanExportStage = z.enum([
  'queued',
  'reading_plan',
  'drawing_sheets',
  'writing_file',
  'ready',
  'failed',
  'cancelled',
]);
export type PlanExportStage = z.infer<typeof PlanExportStage>;

/** `render`: the sheets could not be drawn; `plan_gone`: the plan or version was deleted while
 * queued; `cancelled`: stopped by `DELETE`. */
export const PlanExportFailure = z.enum(['render', 'plan_gone', 'cancelled']);
export type PlanExportFailure = z.infer<typeof PlanExportFailure>;

/** One export; `url` is a short-lived signed GET only while ready. Storage keys are never given. */
export const PlanExport = z
  .object({
    id,
    plan_id: id,
    version: z.number().int().min(1),
    kind: PlanExportKind,
    status: PlanExportStatus,
    stage: PlanExportStage,
    progress_done: z.number().int().min(0),
    progress_total: z.number().int().min(0),
    page_count: z.number().int().min(1).nullable(),
    byte_size: z.number().int().min(0).nullable(),
    file_name: z.string().min(1).max(160),
    url: z.string().nullable(),
    url_expires_at: isoInstant.nullable(),
    failure_reason: PlanExportFailure.nullable(),
    /** W2.10: the drawing issue an a3_set prints; absent or null on every other kind. */
    issue_id: id.nullable().optional(),
    /** AHS-P03.5: the piece of a `part_glb` or `step_draft`; absent on every other kind. */
    object_id: PlanId.optional(),
    /** AHS-P03.5: `PART_EXPORT_LABELS[kind]` on a piece export; absent on every other kind. */
    label: z.string().min(1).max(80).optional(),
    created_at: isoInstant,
  })
  .strict();
export type PlanExport = z.infer<typeof PlanExport>;

/** The J-39 job payload on the `exports` queue. */
export const PlanSheetsJob = z.object({ export_id: id }).strict();
export type PlanSheetsJob = z.infer<typeof PlanSheetsJob>;
