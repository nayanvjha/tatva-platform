import { AiCapability, AiRunErrorCode, AiRunStatus, ImageAspect } from './ai';
import { DesignOutputStatus } from './design-status';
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

/**
 * AI3-07: "Start from an idea". A picture with no source photo, in one of four categories. The
 * member fills a short structured brief; the API compiles it with the category's stored prompt
 * (`ai_prompts`, capability `image_generate`, version `<category>_concept.p1`) and the active
 * instruction rules of the category's workflow, and starts an `image_generate` run. Every result
 * is a `visual_concept` (a picture to explore a look; sizes and safety are not checked).
 */
export const CONCEPT_CATEGORIES = ['furniture', 'ceiling', 'wall', 'exterior'] as const;
export const ConceptCategory = z.enum(CONCEPT_CATEGORIES);
export type ConceptCategory = z.infer<typeof ConceptCategory>;

/** What each category is about: a closed list per category (the brief's `subject`). */
export const CONCEPT_SUBJECTS: Readonly<Record<ConceptCategory, readonly string[]>> = {
  furniture: [
    'sofa',
    'bed',
    'wardrobe',
    'dining_table',
    'chair',
    'tv_unit',
    'study_desk',
    'bookshelf',
    'coffee_table',
    'shoe_rack',
    'pooja_unit',
    'other',
  ],
  ceiling: ['living_room', 'bedroom', 'kitchen', 'dining', 'kids_room', 'pooja_room', 'other'],
  wall: ['feature_wall', 'tv_wall', 'bed_back_wall', 'entrance_wall', 'pooja_wall', 'other'],
  exterior: ['independent_house', 'villa', 'row_house', 'apartment_block', 'shop_front', 'other'],
};

export const ConceptBrief = z
  .object({
    category: ConceptCategory,
    subject: z.string().min(1).max(40),
    style: words(60).optional(),
    materials: z.array(words(40)).max(5).optional(),
    colours: z.array(words(40)).max(5).optional(),
    notes: words(500).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!CONCEPT_SUBJECTS[b.category].includes(b.subject))
      ctx.addIssue({ code: 'custom', path: ['subject'], message: 'subject_not_in_category' });
  });
export type ConceptBrief = z.infer<typeof ConceptBrief>;

/** `POST /ai/images/concepts` (AI3-07): one to four pictures from a brief. 202 with the run. */
export const ImageConceptBody = z
  .object({
    brief: ConceptBrief,
    count: z.number().int().min(1).max(4),
    aspect: ImageAspect.exclude(['auto']).optional(),
    ...homeProject,
  })
  .strict();
export type ImageConceptBody = z.infer<typeof ImageConceptBody>;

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
    /** AI3-07: on a "Start from an idea" run, its category; absent on other runs. */
    concept_category: ConceptCategory.optional(),
    /** AI3-07: `visual_concept` for a picture made from words (no design behind it). */
    design_status: DesignOutputStatus.optional(),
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
      /** AI3-07: a "Start from an idea" run: the brief and the stored prompt version it used. */
      concept: z
        .object({
          category: ConceptCategory,
          brief: ConceptBrief,
          prompt_version: z.string().min(1).max(60),
          rules: z.number().int().min(0),
        })
        .strict()
        .optional(),
      /**
       * AI3-11: a concept of a room planned from typed sizes (`POST /workspace/spatial-plans`). The
       * words were compiled by the API from the stored `spatial_plan.p1` prompt, the brief and the
       * layout in words, so the worker puts no generic template in front of them.
       */
      spatial_plan: z
        .object({
          design_project_id: id,
          prompt_version: z.string().min(1).max(60),
          layout_lines: z.number().int().min(0),
          rules: z.number().int().min(0),
        })
        .strict()
        .optional(),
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
