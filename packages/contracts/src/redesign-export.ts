import { z } from 'zod';

/**
 * EC-011a (home design ecosystem Prompt 011a, spec EC-R-11; D-EC-11A01 to D-EC-11A08): download a
 * kept redesign version as a PNG with the "Made with Tatva AI" mark burned into the pixels, either the
 * design alone (`image`) or the person's photo and the design side by side (`before_after`). Made
 * on the server by J-41 (`j41-redesign-export` on the `exports` queue), modelled on the board PDF
 * (J-25) and the plan drawing sheets (J-39): the API answers with a `RedesignExport` whose `stage` is
 * the real step the worker is on, and a short-lived signed link once it is ready. The file is
 * deleted after delivery or by the sweep. Only versions made with AI can be exported (409
 * `REDESIGN_EXPORT_NOT_AI` otherwise): the person's own photo is already on their phone.
 */

const id = z.uuid();
const isoInstant = z.iso.datetime({ offset: false });

/** Link life and sweep age (D-EC-11A05): the board and plan export values, fixed in code. */
export const REDESIGN_EXPORT_URL_TTL_SECONDS = 300;
export const REDESIGN_EXPORT_SWEEP_AFTER_MINUTES = 30;

/** Longest edge of an exported design, and widest before and after (D-EC-11A03). */
export const REDESIGN_EXPORT_MAX_EDGE = 2048;
export const REDESIGN_EXPORT_PAIR_MAX_WIDTH = 2560;

export const RedesignExportKind = z.enum(['image', 'before_after']);
export type RedesignExportKind = z.infer<typeof RedesignExportKind>;

/** `POST /rooms/versions/{versionId}/exports`. */
export const CreateRedesignExport = z.object({ kind: RedesignExportKind }).strict();
export type CreateRedesignExport = z.infer<typeof CreateRedesignExport>;

export const RedesignExportStatus = z.enum(['queued', 'preparing', 'ready', 'failed', 'cancelled']);
export type RedesignExportStatus = z.infer<typeof RedesignExportStatus>;

/** The real steps, in order. The app shows words for these, never a percentage. */
export const RedesignExportStage = z.enum([
  'queued',
  'reading_image',
  'adding_mark',
  'writing_file',
  'ready',
  'failed',
  'cancelled',
]);
export type RedesignExportStage = z.infer<typeof RedesignExportStage>;

/** `render`: the image could not be made; `design_gone`: the version, its project or its image
 * was deleted while queued; `cancelled`: stopped by `DELETE`. */
export const RedesignExportFailure = z.enum(['render', 'design_gone', 'cancelled']);
export type RedesignExportFailure = z.infer<typeof RedesignExportFailure>;

export const RedesignExport = z
  .object({
    id,
    version_id: id,
    project_id: id,
    kind: RedesignExportKind,
    status: RedesignExportStatus,
    stage: RedesignExportStage,
    /** Pixel size and bytes once ready, so the app can say the size before the download starts. */
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    byte_size: z.number().int().min(0).nullable(),
    /** "Living room, version 3, Made with Tatva AI.png", safe for a phone's file system. */
    file_name: z.string().min(1).max(260),
    /** Signed `image/png` link while ready; never a storage key. */
    url: z.string().url().nullable(),
    url_expires_at: isoInstant.nullable(),
    failure_reason: RedesignExportFailure.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type RedesignExport = z.infer<typeof RedesignExport>;
