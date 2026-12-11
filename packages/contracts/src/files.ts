import { PortfolioStatus } from './portfolio';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/** 15 x 1,048,576 bytes (07 §3.6.1 `files_size_ck`, FND-PORT-3). */
export const MAX_UPLOAD_BYTES = 15_728_640;

/**
 * Types the API accepts (T-4, MVP-D-096: images only). The app converts iPhone HEIC photos to
 * JPEG before upload, so HEIC never reaches the API; PDF is not accepted (documents are photos).
 */
export const UPLOAD_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type UploadMime = (typeof UPLOAD_MIME)[number];

/**
 * `data_export`, `ai_input`, `ai_output`, `board_export`, `library_asset`, `plan_export`, `redesign_export`,
 * `ai_master`, `ai_mask` and `ai_reference` are server-only: a client request answers 403
 * `FILE_PURPOSE_NOT_ALLOWED`. `board_photo` (MB-2, own photos on boards) is refused the same way
 * until the own-photo moderation policy exists (OD-12, D-MB2-04).
 */
export const FilePurpose = z.enum([
  'cover',
  'portfolio',
  'verification',
  'message',
  'data_export',
  'board_photo',
  'ai_input',
  'ai_output',
  // A4 (0024, D-A4-36): board PDF exports made by J-25, server-only and deleted after delivery.
  'board_export',
  // TC-3 (0030, D-TC-37): content library images, uploaded by staff and owned by the library holder.
  'library_asset',
  // DS-063 (0043, D-DS-252): plan drawing sheets made by J-39, server-only, deleted after delivery.
  'plan_export',
  // BF-141 / DS-055 (0058): a photo of a wall taken on a site visit; private, read by the plan's
  // owner and the visitor only, location data removed by J-12 (`exif_stripped`).
  'site_photo',
  // EC-011a (0063, D-EC-11A02): a redesign PNG with the "Made with AI" mark made by J-41,
  // server-only, deleted after delivery.
  'redesign_export',
  // ARD 03A (0066, D-ARD-07): the untagged private master of an AI image, made by J-30; never served
  // (`GET /files/{id}` answers 404). Re-edits send it to the provider instead of the tagged display.
  'ai_master',
  // ARD 03A (0066): region masks (opened for upload by P09) and member reference pictures (opened
  // by P08); server-only until then (R-12).
  'ai_mask',
  'ai_reference',
  // SI-003 (0069, D-SI-05): a member's uploaded plan image (a PDF's first page is rasterised in the
  // browser first). Private to the owner, not moderated, only while `spatial_capture` is on.
  'plan_input',
  // G-13 (0076): a picture dropped, pasted or picked onto a Creative Canvas; private, J-12 processed.
  'canvas_asset',
  // G-15 (0079): a PNG, JPG or PDF the canvas-export job renders; server-only, private, swept.
  'canvas_export',
  // Scenario 2 W0.06 (0094): a design asset file (GLB model or texture picture), opened only by the
  // design assets routes (staff, or a supplier member for a variant slot); private until published.
  'design_asset',
  // Scenario 2 W1.09 (0099): an issued or stamped drawing PDF; server-only, private, never swept.
  'drawing_issue',
  // Scenario 2 W3.02 (0111): a photo of a physical sample taken at site by a plan writer; private,
  // read by the plan's members through a short signed link, never moderated, never sent to Tatva AI.
  'spec_sample',
  // Scenario 2 W4.04 (0115): a site photo of a job, added by either person of the job; private,
  // read by the job's two people through a short signed link, never moderated, never sent to Tatva AI.
  'project_evidence',
  // Scenario 2 W4.02 (0120): the handover pack PDF of a job, made by the worker; server-only, private,
  // downloaded by the job's two people through the export's short signed link, kept while the job exists.
  'project_export',
  // AHS-P02.4 (0128, 0129): the 3D preview (GLB) of one furniture piece, built by the worker's
  // geometry job from the piece's part spec; server-only, private, never served by `GET /files/{id}`
  // (read through the plan's preview route), keyed by spec hash.
  'geometry_preview',
]);
export type FilePurpose = z.infer<typeof FilePurpose>;

/**
 * Purposes a client may never create (403 `FILE_PURPOSE_NOT_ALLOWED`). `ai_reference` (ARD 08) and
 * `ai_mask` (ARD 09) stay listed: the files service opens them on their own gated paths first.
 */
export const SERVER_ONLY_PURPOSES = [
  'data_export',
  'canvas_export',
  'ai_input',
  'ai_output',
  'board_export',
  'library_asset',
  'plan_export',
  'redesign_export',
  'ai_master',
  // G-11: `ai_mask` is open for member upload (masked edits); J-12 keeps it PNG and 0/255.
  'ai_reference',
  'design_asset',
  'drawing_issue',
  'project_export',
  'geometry_preview',
] as const;

/**
 * ARD 03A (D-ARD-07): purposes `GET /files/{id}` never serves, whoever asks. AHS-P02.4: a
 * `geometry_preview` is shared by every plan whose piece has the same spec hash, so it is read only
 * through `GET /plans/{id}/parts/{object_id}/preview.glb`, after the asking plan's access check.
 */
export const NEVER_SERVED_PURPOSES = ['ai_master', 'geometry_preview'] as const;

/**
 * Stored derivatives (MB-2, 21/04 section 3.3): the three JPEG rungs from P5 and the two WebP
 * rungs for tiles (`w400` for 1x and 2x tiles, `w800` for 3x, tablets and detail).
 */
export const FileVariant = z.enum(['original', 'display', 'thumb', 'w400', 'w800']);
export type FileVariant = z.infer<typeof FileVariant>;

/** Where a file came from (MB-2, `files.source_kind`); immutable after insert. */
export const FileSourceKind = z.enum(['user_upload', 'ai_output', 'licensed', 'tatva_owned']);
export type FileSourceKind = z.infer<typeof FileSourceKind>;

/**
 * 08 §2.7 `POST /files`. Type and size are checked by the service so they answer with their own
 * codes (400 `FILE_TYPE_NOT_ALLOWED`, 413 `FILE_TOO_LARGE`); file names are never accepted.
 */
export const CreateFile = z
  .object({
    purpose: FilePurpose,
    mime: z.string().min(1).max(100),
    size_bytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'sha256_hex'),
  })
  .strict();
export type CreateFile = z.infer<typeof CreateFile>;

export const CreateFileResult = z
  .object({
    file_id: z.uuid(),
    upload: z
      .object({
        /** Presigned POST: send `fields` then the file as multipart form data to `url`. */
        url: z.string().url(),
        fields: z.record(z.string(), z.string()),
        expires_at: isoInstant,
      })
      .strict(),
  })
  .strict();
export type CreateFileResult = z.infer<typeof CreateFileResult>;

/** 08 §2.7 `GET /files/{id}/status`. `ready`: clean, metadata removed and, if moderated, approved. */
export const FileStatus = z
  .object({
    file_id: z.uuid(),
    purpose: FilePurpose,
    scan_status: z.enum(['pending', 'clean', 'blocked']),
    moderation_status: z.enum(['pending', 'approved', 'flagged', 'removed', 'not_applicable']),
    exif_stripped: z.boolean(),
    ready: z.boolean(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
  })
  .strict();
export type FileStatus = z.infer<typeof FileStatus>;

export const FileVariantQuery = z.object({ variant: FileVariant.default('display') }).strict();
export type FileVariantQuery = z.infer<typeof FileVariantQuery>;

/** 08 §4.4.3 `GET /admin/files/{id}`: JSON (not a redirect) so the console viewer can render it. */
export const AdminFileLink = z
  .object({
    url: z.string().url(),
    expires_at: isoInstant,
    mime: z.string(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
  })
  .strict();
export type AdminFileLink = z.infer<typeof AdminFileLink>;

/**
 * Image review queue (D-RW-04): cover and portfolio images that are processed and waiting for a
 * staff decision (`pending` under staff review, `flagged` by an automated moderator), oldest first.
 */
export const AdminReviewItem = z
  .object({
    file_id: z.uuid(),
    /** ARD 13: `ai_output` (AI Redesign images) waits in the same queue (D-ARD-20). */
    purpose: z.enum(['cover', 'portfolio', 'ai_output']),
    moderation_status: z.enum(['pending', 'flagged']),
    owner_user_id: z.uuid(),
    owner_name: z.string().nullable(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    created_at: isoInstant,
    /**
     * The project a portfolio photo belongs to (D-P6-26): the professional's own title and the
     * project status; null for a profile image. Only photos attached to a non-deleted project are
     * queued, so a portfolio item always carries one.
     */
    project: z
      .object({ id: z.uuid(), title: z.string(), status: PortfolioStatus })
      .strict()
      .nullable(),
    /**
     * MB-6 duplicate hints (prompt 07 section 5.3): an `exact` sha256 match with another clean
     * file of a different owner, or a `near` pHash match within `media.phash_hamming_max` bits.
     */
    duplicate_of: z
      .array(
        z
          .object({
            file_id: z.uuid(),
            kind: z.enum(['exact', 'near']),
            distance: z.number().int().min(0).max(64),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
export type AdminReviewItem = z.infer<typeof AdminReviewItem>;

export const AdminReviewList = z
  .object({
    data: z.array(AdminReviewItem),
    total: z.number().int().min(0),
    /** Scenario 2 W1.03: when the oldest waiting image arrived; null when nothing waits. */
    oldest_waiting_at: z.string().nullable(),
  })
  .strict();

/** `GET /admin/files/review?filter=duplicates` keeps only items with a duplicate hint (MB-6). */
export const AdminReviewQuery = z
  .object({ filter: z.enum(['all', 'duplicates']).default('all') })
  .strict();
export type AdminReviewQuery = z.infer<typeof AdminReviewQuery>;
export type AdminReviewList = z.infer<typeof AdminReviewList>;

/** `POST /admin/files/{id}/moderation`: approve makes the image usable; remove keeps it private. */
export const ModerationDecision = z.object({ decision: z.enum(['approve', 'remove']) }).strict();
export type ModerationDecision = z.infer<typeof ModerationDecision>;

export const ModerationDecisionResult = z
  .object({
    file_id: z.uuid(),
    moderation_status: z.enum(['approved', 'removed']),
  })
  .strict();
export type ModerationDecisionResult = z.infer<typeof ModerationDecisionResult>;
