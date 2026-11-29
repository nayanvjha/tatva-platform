import { AiCapability, AiRunErrorCode, AiRunStatus, ImageAspect } from './ai';
import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const words = (max: number) => z.string().trim().min(1).max(max);

/**
 * G-11 (0.144.0, API_PLAN section 4, 10_IMAGE_ENGINE): the image engine routes. Every route is
 * behind its `features.image_*` flag and `ai.capabilities` switch; without the image key staging
 * answers 503 `AI_DISABLED` with `details.reason = 'not_set_up'` and the UI says "Not set up yet".
 * The fake adapter runs only in local and test. `home_project_id` ties the run to a spine project
 * (G-10): the run's `project_id` and a `project_assets` row for each result.
 */

/** Where a result goes as well as its own place: a spine project the member can edit. */
const homeProject = { home_project_id: id.optional() };

/** `POST /workspace/projects/{id}/masked-edits` (G-11): change one part of a version (a masked edit). */
export const WorkspaceEditCreate = z
  .object({
    base_version_id: id,
    /** The member's `ai_mask` upload (PNG, white = change). Required for a local edit. */
    mask_file_id: id.optional(),
    kind: z.enum(['material', 'colour', 'replace', 'remove', 'add', 'lighting']),
    scope: z.enum(['local', 'whole']),
    instruction: words(1000),
    negative: words(1000).optional(),
    ...homeProject,
  })
  .strict()
  .refine((b) => b.scope === 'whole' || b.mask_file_id !== undefined, {
    message: 'mask_required',
    path: ['mask_file_id'],
  });
export type WorkspaceEditCreate = z.infer<typeof WorkspaceEditCreate>;

export const WorkspaceEditStatus = z.enum([
  'queued',
  'running',
  'done',
  'failed',
  'refused',
  'cancelled',
]);
export type WorkspaceEditStatus = z.infer<typeof WorkspaceEditStatus>;

/** One edit and where it stands; its state follows its run (the older `WorkspaceEdit` placeholder in workspace.ts stays for P09 callers). */
export const WorkspaceEditView = z
  .object({
    id,
    project_id: id,
    base_version_id: id,
    kind: WorkspaceEditCreate.shape.kind,
    scope: WorkspaceEditCreate.shape.scope,
    status: WorkspaceEditStatus,
    run_id: id.nullable(),
    result_version_id: id.nullable(),
    failure_code: z.string().nullable(),
    /** Machine notes from the run (for example `mask_scaled`, `negative_folded`, `output_resized:1024x768`). */
    notes: z.array(z.string()),
    created_at: isoInstant,
  })
  .strict();
export type WorkspaceEditView = z.infer<typeof WorkspaceEditView>;

/** `POST /workspace/projects/{id}/variations`: two to four more takes on a version. */
export const VariationsCreate = z
  .object({ version_id: id, count: z.number().int().min(2).max(4), ...homeProject })
  .strict();
export type VariationsCreate = z.infer<typeof VariationsCreate>;

/** `POST /ai/images/generate`: a new picture from words. */
export const ImageGenerateBody = z
  .object({
    instruction: words(1000),
    negative: words(1000).optional(),
    count: z.number().int().min(1).max(4),
    aspect: ImageAspect.exclude(['auto']).optional(),
    ...homeProject,
  })
  .strict();
export type ImageGenerateBody = z.infer<typeof ImageGenerateBody>;

/** `POST /ai/images/{outputId}/outpaint`: widen a picture to a new shape. */
export const OutpaintBody = z
  .object({
    target_aspect: ImageAspect.exclude(['auto']),
    instruction: words(1000).optional(),
    ...homeProject,
  })
  .strict();
export type OutpaintBody = z.infer<typeof OutpaintBody>;

/** `POST /ai/images/{outputId}/enhance`: `basic` is a fixed adjustment with no AI; `ai` an edit call. */
export const EnhanceBody = z.object({ tier: z.enum(['basic', 'ai']), ...homeProject }).strict();
export type EnhanceBody = z.infer<typeof EnhanceBody>;

/** `POST /ai/images/{outputId}/upscale`: only the fixed tier runs ("Enlarged, no detail added"). */
export const UpscaleBody = z
  .object({ factor: z.union([z.literal(2), z.literal(4)]), ...homeProject })
  .strict();
export type UpscaleBody = z.infer<typeof UpscaleBody>;

/** The words a result carries, so the member knows what kind of change it is. */
export const ImageResultLabel = z.enum([
  'made_with_ai',
  'adjusted_no_ai',
  'enlarged_no_detail',
  'variations_not_reproducible',
]);
export type ImageResultLabel = z.infer<typeof ImageResultLabel>;

export const AiImageOutput = z
  .object({ output_id: id, file_id: id.nullable(), variant_index: z.number().int().min(0) })
  .strict();
export type AiImageOutput = z.infer<typeof AiImageOutput>;

/** A run of one of the image routes and its results (202 on create, 200 on read). */
export const AiImageRun = z
  .object({
    run_id: id,
    capability: AiCapability,
    status: AiRunStatus,
    error_code: AiRunErrorCode.nullable(),
    outputs: z.array(AiImageOutput),
    labels: z.array(ImageResultLabel),
    notes: z.array(z.string()),
    home_project_id: id.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type AiImageRun = z.infer<typeof AiImageRun>;

/**
 * The documented `ai_runs.params` shape per image capability (10_IMAGE_ENGINE section 3.2). The API
 * writes these; the worker reads them. Never a free-form pass-through.
 */
export const ImageRunParams = {
  room_edit: z
    .object({
      instruction: z.string(),
      edit_id: id,
      base_version_id: id,
      kind: z.string(),
      scope: z.string(),
      concepts: z.literal(1),
    })
    .strict(),
  image_generate: z
    .object({
      instruction: z.string(),
      concepts: z.number().int().min(1).max(4),
      aspect: z.string().optional(),
    })
    .strict(),
  image_outpaint: z
    .object({ instruction: z.string(), target_aspect: z.string(), concepts: z.literal(1) })
    .strict(),
  image_enhance: z.object({ tier: z.enum(['basic', 'ai']), concepts: z.literal(1) }).strict(),
  image_upscale: z
    .object({ factor: z.number().int().min(2).max(4), concepts: z.literal(1) })
    .strict(),
} as const;
