import { createHash } from 'node:crypto';
import { ExecutorLimits } from '@tatva/contracts';
import { z } from 'zod';

/** Queue and job names shared by the API (producer) and the worker (consumer). */
export const MEDIA_QUEUE = 'media';
/** J-12 (08 §2.7): sniff, re-encode and strip metadata, derivatives, moderation. */
export const PROCESS_FILE_JOB = 'j12-process-file';
export interface ProcessFileData {
  fileId: string;
}

/**
 * Crop render (P6-PLAN-ADDENDUM A3, D-P6-20): the API enqueues it after commit whenever a
 * portfolio image's crop changes; the worker (phase 1.3) renders private derivatives from the
 * `original` variant, or clears them when the crop was removed. A job whose `version` no longer
 * matches the image's current crop does nothing.
 */
/**
 * Scenario 2 W0.06: checks a design asset's GLB (size, triangles, textures, up axis, bounding box in
 * mm) and, for a supplier slot, fills `catalogue_variant_assets` on a pass. GLB files are parsed
 * only in the worker, never in the API process.
 */
export const DESIGN_ASSET_VALIDATE_JOB = 'design-asset-validate';
export interface DesignAssetValidateData {
  assetId: string;
}
export const designAssetValidateJobId = (assetId: string) => `dav-${assetId}`;

export const CROP_RENDER_JOB = 'crop-render';
export interface CropRenderData {
  imageId: string;
  /** `cropVersion()` of the crop the API saved, or null when the crop was cleared. */
  version: string | null;
}

/** The crop shape stored in `portfolio_images.crop` (contracts `ImageCrop`). */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
  aspect: string;
}

/**
 * First 8 hex characters of SHA-256 of the crop as canonical JSON (keys sorted), so the API and
 * the worker derive the same version from the same rectangle whatever the key order.
 */
export function cropVersion(crop: CropRect): string {
  const canonical = JSON.stringify(
    Object.fromEntries(Object.entries(crop).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  );
  return createHash('sha256').update(canonical).digest('hex').slice(0, 8);
}

/** BullMQ job id `crop-{image_id}-{v}` (`none` for a cleared crop; ids may not contain ":"). */
export function cropRenderJobId(imageId: string, version: string | null): string {
  return `crop-${imageId}-${version ?? 'none'}`;
}

/** The worker's maintenance queue (cron jobs, J-08). The API produces only J-08 on it. */
/**
 * MB-6 removal purge (prompt 07 section 5.5): after staff resolve a removal request as `removed`,
 * the public derivatives of the file are deleted from the bucket. The original stays private until
 * the file's own purge (J-15). Idempotent by `removalRequestId` and `fileId` (jobId).
 */
export const REMOVAL_PURGE_JOB = 'removal-purge';
export interface RemovalPurgeData {
  removalRequestId: string;
  fileId: string;
}
export const removalPurgeJobId = (removalRequestId: string, fileId: string) =>
  `removal-purge-${removalRequestId}-${fileId}`;

export const MAINTENANCE_QUEUE = 'maintenance';

/**
 * J-08 verification SLA (D-P7-15): the API enqueues one delayed job per submit and resubmit,
 * due at the case's `sla_due_at`; the 15-minute sweeper (phase 2.3) catches any job that was
 * lost. A job whose case was decided, resubmitted or already alerted does nothing.
 */
export const VERIFICATION_SLA_JOB = 'j08-sla';
export interface VerificationSlaData {
  caseId: string;
  /** `sla_due_at` as an ISO instant; a job for an older clock does nothing. */
  dueAt: string;
}

/** BullMQ job id `j08-{case_id}-{sla_due_at epoch seconds}` (ids may not contain ":"). */
export function verificationSlaJobId(caseId: string, dueAt: Date): string {
  return `j08-${caseId}-${Math.floor(dueAt.getTime() / 1000)}`;
}

/**
 * J-19 first-reply statistics (08 line 1804, DISCOVERY-007, D-P9-14): the API enqueues one job
 * after a professional's first reply commits; the worker recomputes that professional's median
 * first-reply time and sample size. Idempotent, so a repeat or a late job is harmless.
 */
export const FIRST_REPLY_STATS_JOB = 'j19-first-reply';
export interface FirstReplyStatsData {
  professionalId: string;
}

/** One waiting job per professional (`j19-{professional_id}`); later replies reuse it. */
export const firstReplyStatsJobId = (professionalId: string) => `j19-${professionalId}`;

/**
 * J-36 library import (Track C Part 3, TC3.4; D-TC-51): on demand from
 * `POST /admin/studio/library/import`, one attempt, on the maintenance queue. The worker refuses it
 * in production and while `features.licensed_content` is off, whatever the API already checked.
 */
export const LIBRARY_IMPORT_JOB = 'j36-library-import';
export interface LibraryImportData {
  runId: string;
  sourceId: string;
  licenceId: string;
  queries: string[];
  /** At most `library.import.max_per_run`; the worker applies the smaller. */
  cap?: number;
  /** The super admin who asked (audit only). */
  staffId: string;
}

/** One job per run (`j36-{run_id}`). */
export const libraryImportJobId = (runId: string) => `j36-${runId}`;

/** MB-8 AI platform: one queue, `ai` (prompt 09 section 7). The API produces J-30; the worker runs all four. */
export const AI_QUEUE = 'ai';
/** J-30: one AI run (adapter call, retries, validation, outputs). jobId `j30-{runId}`. */
export const AI_RUN_JOB = 'j30-ai-run';
export interface AiRunData {
  runId: string;
  /**
   * ARD 13 (D-ARD-20): the API request id that queued the run. The worker binds it to its log lines
   * and Sentry scope and writes it into each `ai_run_events.detail.request_id`. Absent on jobs
   * queued before ARD 13 and by schedulers.
   */
  requestId?: string;
}
/** J-31: AI retention (inputs after `input_days`, unkept outputs after `unkept_output_days`, deleted runs). */
export const AI_RETENTION_JOB = 'j31-ai-retention';
export interface AiRetentionData {
  /** Set by `DELETE /ai/runs/{id}` for an immediate purge of one run; absent for the daily sweep. */
  runId?: string;
}
/** J-32: usage period reset (removes `ai_usage` rows of ended periods). */
export const AI_USAGE_RESET_JOB = 'j32-ai-usage-reset';
/**
 * ARD 12 J-43: output quality checks (`ai.checks.enabled`, false by default). jobId `j43-{outputId}`,
 * low priority, queued by the worker after J-30 stores image outputs. Informational only.
 */
export const AI_QUALITY_CHECK_JOB = 'j43-ai-quality-check';
export interface AiQualityCheckData {
  outputId: string;
  /** ARD 13: carried from the J-30 job that stored the output. */
  requestId?: string;
}
/**
 * ARD 13 (D-ARD-20): one-off backfill that moderates `ai_output` files still `pending` from before
 * output moderation existed (jobId `ai-output-moderation-backfill`, queued by hand with the worker
 * CLI). Each file goes through the configured moderator exactly as J-30 does now.
 */
export const AI_OUTPUT_MODERATION_BACKFILL_JOB = 'ai-output-moderation-backfill';
export interface AiOutputModerationBackfillData {
  /** At most this many files per run (default 200). */
  limit?: number;
}
/** Tag suggestions (OD-05: invisible, `ai.tagging.enabled` false by default). jobId `tag-suggest-{fileId}`. */
export const AI_TAG_SUGGEST_JOB = 'ai-tag-suggest';
export interface AiTagSuggestData {
  fileId: string;
}

/**
 * A4 board PDF export (D-A4-30): its own queue, so a slow PDF never holds maintenance, media or AI
 * jobs. The API produces J-25 (jobId = the export id); the worker runs it and the sweep.
 */
export const EXPORT_QUEUE = 'exports';
/**
 * G-15: canvas exports (PNG, JPG, PDF) on their own queue, concurrency 1, so a long render never holds
 * board PDFs or plan sheets (13_BACKEND section 5; recorded in docs/canvas/G-15-RECORD.md). jobId
 * `ce-{export_id}`. The sweep runs on `maintenance`.
 */
export const CANVAS_EXPORT_QUEUE = 'canvas-export';
export const CANVAS_EXPORT_JOB = 'canvas-export';
export interface CanvasExportData {
  export_id: string;
}
export const CANVAS_EXPORT_SWEEP_JOB = 'canvas-export-sweep';
/** J-25: one board PDF. */
export const BOARD_EXPORT_JOB = 'j25-board-export';
export interface BoardExportData {
  export_id: string;
}
/**
 * J-39 (DS-063, D-DS-254): one plan's drawing sheets as a PDF, on the same `exports` queue. The API
 * produces it with jobId `j39-{export_id}`; the worker routes by name, so J-25 is unchanged.
 */
/**
 * Scenario 2 W1.09: renders one drawing issue on the `exports` queue: the issued file
 * (`approval_id` absent) or a stamped copy for one approval. jobId `drawing-issue-{issue_id}` or
 * `drawing-issue-{issue_id}-{approval_id}`.
 */
export const DRAWING_ISSUE_JOB = 'drawing-issue-render';
export interface DrawingIssueData {
  issue_id: string;
  approval_id?: string;
}
export const PLAN_SHEETS_JOB = 'j39-plan-sheets';
export interface PlanSheetsData {
  export_id: string;
}
/**
 * SI-006: one plan's Spatial Snapshot as a one-page PDF, on the same `exports` queue and the same
 * `plan_exports` table (kind `spatial_snapshot`). The API produces it with jobId `j39s-{export_id}`;
 * the worker routes by name.
 */
export const SPATIAL_SNAPSHOT_JOB = 'j39-spatial-snapshot';
export interface SpatialSnapshotData {
  export_id: string;
}
/** Scenario 2 W2.10: the combined A3 drawing set of one `plan_exports` row (kind `a3_set`), on
 * the `exports` queue; job id `j39a-<export id>`. The J-39 sweep removes its files. */
export const A3_SET_JOB = 'j39-plan-a3-set';
export interface A3SetData {
  export_id: string;
}
/** Scenario 2 W3.03: the cabinet schedule PDF of one `plan_exports` row (kind `cabinet_schedule`),
 * on the `exports` queue; job id `j39c-<export id>`. The J-39 sweep removes its files. */
export const CABINET_SCHEDULE_JOB = 'j39-plan-cabinet-schedule';
export interface CabinetScheduleData {
  export_id: string;
}
/**
 * Scenario 2 W4.02: the handover pack PDF of one `project_exports` row, on the `exports` queue; job id
 * `pe-<export id>`, three attempts (a failed render is retried; the row is marked failed only after the
 * last). The pack is kept while the job exists. `PROJECT_EXPORT_SWEEP_JOB` (maintenance) fails rows
 * stuck in queued or rendering so the job can ask again; it never removes a ready file.
 */
export const PROJECT_EXPORT_JOB = 'project-export';
export const PROJECT_EXPORT_ATTEMPTS = 3;
export interface ProjectExportData {
  export_id: string;
}
export const PROJECT_EXPORT_SWEEP_JOB = 'project-export-sweep';
/**
 * J-41 (EC-011a, D-EC-11A01): one redesign version as a PNG with the "Made with AI" mark, on the same
 * `exports` queue. The API produces it with jobId `j41-{export_id}`; the worker routes by name.
 */
export const REDESIGN_EXPORT_JOB = 'j41-redesign-export';
export interface RedesignExportData {
  export_id: string;
  /** ARD 13: the API request id that queued the export. */
  request_id?: string;
}

/**
 * J-23 Ideas feed order keys (Track C Part 14, TC14.3; D-TC-106): refreshes `ideas_feed_order` (0035)
 * on the maintenance queue, on a schedule of `ideas.feed_order.refresh_seconds`, and on demand after a
 * portfolio project or a Studio design is published or unpublished and after the sweeps that change
 * eligibility. Every on-demand request shares one job id, so at most one refresh waits (debounced).
 * The worker skips the refresh while `ideas.feed_order.enabled` is off.
 */
export const IDEAS_FEED_ORDER_JOB = 'j23-ideas-feed-order';
/** The one pending on-demand refresh (BullMQ ignores an add whose id is already waiting). */
export const IDEAS_FEED_ORDER_PENDING_ID = 'j23-pending';
/** On-demand refreshes wait this long, so a burst of publishes becomes one refresh. */
export const IDEAS_FEED_ORDER_DEBOUNCE_MS = 5_000;

/**
 * J-40 catalogue import (EC-005, TATVA-DOCS/36 Prompt 005; D-EC-05): on demand from
 * `POST /admin/studio/catalogue/ingest/sheet` or `/feed` and its retry, on the maintenance queue,
 * one attempt (the job records its own failure). A run that reaches a source's hourly fetch limit
 * re-queues itself with a delay. The worker re-checks the source's permission before every fetch.
 */
export const CATALOGUE_INGEST_JOB = 'j40-catalogue-ingest';
export interface CatalogueIngestData {
  jobId: string;
  /** Set on a run re-queued after the hourly fetch limit (1, 2, ...). */
  continuation?: number;
}
/** One BullMQ job per attempt and continuation (`j40-{id}-{attempt}[-c{n}]`). */
export const catalogueIngestJobId = (jobId: string, attempt: number, continuation = 0) =>
  `j40-${jobId}-${attempt}${continuation ? `-c${continuation}` : ''}`;

/**
 * The worker's notifications queue (P11 push, W4.05 email). The API produces one job on it: the
 * email verification mail (W4.05). Its data is the person's id and the placeholder hash the API
 * wrote when the address was set, never the address or a code: the worker mints the code, stores
 * only its hash and mails it, and a job whose placeholder was replaced since (a newer address or
 * code) does nothing. One job per placeholder (jobId).
 */
export const NOTIFICATIONS_QUEUE = 'notifications';
export const EMAIL_VERIFY_JOB = 'ntf-email-verify';
export interface EmailVerifyData {
  userId: string;
  /** SHA-256 of a random value nobody holds (`users.email_verification_token_hash` at set time). */
  marker: string;
}
export const emailVerifyJobId = (userId: string, marker: string) =>
  `email-verify-${userId}-${marker.slice(0, 16)}`;

/**
 * AHS-P02.4: geometry evaluation, one more job name on the existing `ai` queue (AD-S2-13: no new
 * service). The payload names a `geometry_jobs` row and the spec it promises (by hash); it never
 * carries the spec or a program, so a tampered queue entry cannot inject geometry code (AHS
 * research doc 27). The worker reads the spec from `home_plan_versions.scene` (or a proposal's
 * `ai_runs` row), recomputes its hash and compiles it itself. Fields and ranges: AHS research doc 26 section 6.
 */
export const GEOM_EVAL_JOB = 'geom-eval';
export const GeomEvalData = z
  .object({
    geometry_job_id: z.string().uuid(),
    /**
     * A Tatva AI proposal preview (AHS-P02.7): the `part_model` run whose stored proposal holds the
     * spec. It must equal the row's `run_id`; the worker reads the spec from that run, never here.
     */
    run_id: z.string().uuid().nullable(),
    plan_id: z.string().uuid(),
    plan_version: z.number().int().min(1),
    object_id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
    spec_hash: z.string().regex(/^[0-9a-f]{64}$/),
    outputs: z
      .array(z.enum(['glb', 'png', 'inspection']))
      .min(1)
      .max(3),
    limits: ExecutorLimits,
  })
  .strict();
export type GeomEvalData = z.infer<typeof GeomEvalData>;

/**
 * AHS-P02.9: two maintenance jobs for geometry previews, on the existing `maintenance` queue (no
 * payload). `geom-reaper` ends `geometry_jobs` rows a dead or stuck worker left behind (a running
 * row past twice its timeout fails `TIMED_OUT`). `geom-cache-sweep` keeps the table and the bucket
 * small: failed and cancelled rows older than 180 days go, and a preview file no row has asked
 * for in 30 days is marked deleted and its object removed (both estimates, AHS research doc 26
 * section 8); a later request rebuilds it from the spec.
 */
export const GEOM_REAPER_JOB = 'geom-reaper';
export const GEOM_CACHE_SWEEP_JOB = 'geom-cache-sweep';

/**
 * The content address of one built preview (doc 19 section 8, doc 25 section 5): the spec hash
 * already covers the family, compiler and finish table versions; the executor id and version are
 * added so an engine upgrade never serves stale geometry.
 */
export const geomArtefactKey = (specHash: string, executorId: string, executorVersion: string) =>
  createHash('sha256').update(`${specHash}\n${executorId}\n${executorVersion}`).digest('hex');

/** One BullMQ job per artefact (doc 25 section 5). */
export const geomEvalJobId = (artefactKey: string) => `geom-${artefactKey.slice(0, 24)}`;

/** An executor version as one storage key segment (only `A-Z a-z 0-9 . _ + @ -`). */
export const geomKeySegment = (v: string) => v.replace(/[^A-Za-z0-9._+@-]+/g, '-').slice(0, 64);

/** Doc 25 section 6: `geom/{executor_id}/{executor_version}/{spec_hash}/{name}`. */
export const geomStorageKey = (
  executorId: string,
  executorVersion: string,
  specHash: string,
  name: 'model.glb' | `model-${string}.glb` | 'inspection.json' | `view-${string}.png`,
) => `geom/${executorId}/${geomKeySegment(executorVersion)}/${specHash}/${name}`;

/**
 * AHS-P03.5: one piece export (`plan_exports` kind `part_glb` or `step_draft`) on the existing
 * `exports` queue, beside the J-39 plan exports. Like `geom-eval`, the payload names rows and never
 * carries a spec, a program or geometry: the worker reads the piece's spec at the version, finds the
 * same plan's finished preview of that spec (a cached GLB, never recomputed) and checks it again.
 * Fields: AHS research doc 26 section 6, with `object_id` required (an export is always one piece).
 */
export const GEOM_EXPORT_JOB = 'geom-export';
export const GeomExportData = z
  .object({
    export_id: z.string().uuid(),
    plan_id: z.string().uuid(),
    plan_version: z.number().int().min(1),
    object_id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
    format: z.enum(['part_glb', 'step_draft']),
  })
  .strict();
export type GeomExportData = z.infer<typeof GeomExportData>;
/** One BullMQ job per export row. */
export const geomExportJobId = (exportId: string) => `geomx-${exportId}`;
