import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * G-10 (0.143.0, D-G-04 "extend home_projects"): the project spine. One home project holds
 * everything a member makes: saved collection items, uploads, Studio versions, AI outputs, plans and
 * boards (canvas documents and videos from G-13 and G-18). An asset points at an existing row; it
 * never owns bytes. Behind `features.project_spine` (404 when off) and the web session.
 */
/**
 * W0.03: `professional` is the homeowner's professional on the project: view, comment, edit assets,
 * and update steps and job records; never manage members, rename, archive or delete.
 */
export const ProjectRole = z.enum(['owner', 'editor', 'commenter', 'viewer', 'professional']);
export type ProjectRole = z.infer<typeof ProjectRole>;
export const ProjectMemberRole = z.enum(['editor', 'commenter', 'viewer', 'professional']);
export type ProjectMemberRole = z.infer<typeof ProjectMemberRole>;

export const PROJECT_ASSET_KINDS = [
  'file',
  'studio_design',
  'library_asset',
  'redesign_version',
  'ai_output',
  'plan_version',
  'canvas_document',
  'video_job',
  'board',
  'product',
  /** W0.03: a studio design (design project) at a version. */
  'design_version',
] as const;
export const ProjectAssetKind = z.enum(PROJECT_ASSET_KINDS);
export type ProjectAssetKind = z.infer<typeof ProjectAssetKind>;

export const ProjectAssetSource = z.enum([
  'upload',
  'collection',
  'studio',
  'canvas',
  'plan',
  'video',
  'catalogue',
  'board',
]);
export type ProjectAssetSource = z.infer<typeof ProjectAssetSource>;

/** The licence terms copied when an asset is made (03 section 5.2 rule 2); re-checked on every later use. */
export const ProjectRightsSnapshot = z
  .object({
    licence_type: z.string(),
    allowed_display: z.boolean(),
    allowed_commercial: z.boolean(),
    allowed_edit: z.boolean(),
    allowed_ai_features: z.boolean(),
    attribution_text: z.string().nullable(),
    expires_at: isoInstant.nullable(),
  })
  .strict();
export type ProjectRightsSnapshot = z.infer<typeof ProjectRightsSnapshot>;

/** Written by the server only (ADR 0008): a client can never set any of these. */
export const ProjectProvenance = z
  .object({
    origin: ProjectAssetSource,
    collection_item_id: z.uuid().optional(),
    licence_id: z.uuid().optional(),
    rights: ProjectRightsSnapshot.optional(),
    ai_run_id: z.uuid().optional(),
    model: z.string().max(120).optional(),
    parent_asset_id: z.uuid().optional(),
    data_left_india: z.boolean().optional(),
    measurement_state: z.enum(['measured', 'estimated', 'unknown']).optional(),
    linked_by: z.enum(['member', 'backfill']).optional(),
  })
  .strict();
export type ProjectProvenance = z.infer<typeof ProjectProvenance>;

export const ProjectAsset = z
  .object({
    id: z.uuid(),
    project_id: z.uuid(),
    kind: ProjectAssetKind,
    /** The row it points at (for a plan, the plan id). Null when that row has gone. */
    ref_id: z.uuid().nullable(),
    plan_version: z.number().int().min(1).nullable(),
    title: z.string(),
    /** The picture to show (a display variant is chosen by the client), or null. */
    file_id: z.uuid().nullable(),
    source_kind: ProjectAssetSource,
    made_with_ai: z.boolean(),
    /** The credit line for licensed and professional work, or null. */
    credit: z.string().nullable(),
    /** False when the row it points at was removed or its licence no longer allows display. */
    available: z.boolean(),
    provenance: ProjectProvenance,
    added_by_first_name: z.string().nullable(),
    created_at: isoInstant,
  })
  .strict();
export type ProjectAsset = z.infer<typeof ProjectAsset>;

export const ProjectAssetList = z
  .object({
    data: z.array(ProjectAsset),
    next_cursor: z.string().nullable(),
    /** Live assets per kind in this project (or across the library), for the filter chips. */
    counts: z.partialRecord(ProjectAssetKind, z.number().int().min(0)),
    viewer_role: ProjectRole.nullable(),
  })
  .strict();
export type ProjectAssetList = z.infer<typeof ProjectAssetList>;

const bool = z.enum(['true', 'false']);
export const ProjectAssetListQuery = z
  .object({
    kind: ProjectAssetKind.optional(),
    source: ProjectAssetSource.optional(),
    made_with_ai: bool.optional(),
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(60).optional(),
  })
  .strict();
export type ProjectAssetListQuery = z.infer<typeof ProjectAssetListQuery>;

/** `GET /me/library`: every asset across the projects the member can view. */
export const LibraryQuery = ProjectAssetListQuery.extend({
  project_id: z.uuid().optional(),
}).strict();
export type LibraryQuery = z.infer<typeof LibraryQuery>;

const title = z.string().trim().min(1).max(120).optional();
/**
 * Kind plus its typed id. Canvas documents and videos are not created here (G-13, G-18 add them
 * from their own flows); a creation for those kinds answers ASSET_KIND_MISMATCH.
 */
export const ProjectAssetCreate = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('file'), file_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('studio_design'), studio_design_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('library_asset'), library_asset_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('redesign_version'), redesign_version_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('ai_output'), ai_run_output_id: z.uuid(), title }).strict(),
  z
    .object({
      kind: z.literal('plan_version'),
      plan_id: z.uuid(),
      plan_version: z.number().int().min(1).optional(),
      plan_room_id: z.string().min(1).max(64).optional(),
      /** W0.03: a pinned link names its version (400 VALIDATION_FAILED without `plan_version`). */
      pinned: z.boolean().optional(),
      title,
    })
    .strict(),
  z
    .object({
      kind: z.literal('design_version'),
      design_project_id: z.uuid(),
      design_version: z.number().int().min(1).optional(),
      pinned: z.boolean().optional(),
      title,
    })
    .strict(),
  z.object({ kind: z.literal('board'), board_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('product'), catalogue_product_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('canvas_document'), canvas_document_id: z.uuid(), title }).strict(),
  z.object({ kind: z.literal('video_job'), video_job_id: z.uuid(), title }).strict(),
]);
export type ProjectAssetCreate = z.infer<typeof ProjectAssetCreate>;

export const ProjectAssetPatch = z.object({ title: z.string().trim().min(1).max(120) }).strict();
export type ProjectAssetPatch = z.infer<typeof ProjectAssetPatch>;

export const ProjectMember = z
  .object({
    id: z.uuid(),
    role: ProjectMemberRole,
    status: z.enum(['invited', 'active', 'declined', 'removed', 'left']),
    first_name: z.string().nullable(),
    phone_last4: z.string().nullable(),
    pending_account: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type ProjectMember = z.infer<typeof ProjectMember>;

export const ProjectMemberList = z
  .object({
    owner_first_name: z.string().nullable(),
    data: z.array(ProjectMember),
    viewer_role: ProjectRole,
    /** The caller's own membership row (to leave), or null for the owner. */
    viewer_member_id: z.uuid().nullable(),
    /** `projects.max_members` (a target). */
    max_members: z.number().int().min(1),
  })
  .strict();
export type ProjectMemberList = z.infer<typeof ProjectMemberList>;

export const ProjectMemberInvite = z
  .object({ phone: z.string().trim().min(8).max(20), role: ProjectMemberRole })
  .strict();
export type ProjectMemberInvite = z.infer<typeof ProjectMemberInvite>;

export const ProjectMemberPatch = z.object({ role: ProjectMemberRole }).strict();
export type ProjectMemberPatch = z.infer<typeof ProjectMemberPatch>;

/** A project in the spine list: the member's own and the ones they were invited to. */
export const SpineProject = z
  .object({
    id: z.uuid(),
    name: z.string(),
    role: ProjectRole,
    /** An open invitation the member has not answered (then `invite_id` is set). */
    invite_id: z.uuid().nullable(),
    cover_file_id: z.uuid().nullable(),
    asset_count: z.number().int().min(0),
    last_activity_at: isoInstant,
    owner_first_name: z.string().nullable(),
  })
  .strict();
export type SpineProject = z.infer<typeof SpineProject>;

export const SpineProjectList = z.object({ data: z.array(SpineProject) }).strict();
export type SpineProjectList = z.infer<typeof SpineProjectList>;

/**
 * G-10 gap: `GET /home-projects/{id}/assets/{assetId}/image` and `GET /home-projects/{id}/cover/image`
 * answer a short 302 to a signed picture link, for someone on the project only. The two picture
 * sizes a card or a cover draws.
 */
export const ProjectImageQuery = z
  .object({ variant: z.enum(['display', 'thumb']).default('display') })
  .strict();
export type ProjectImageQuery = z.infer<typeof ProjectImageQuery>;

/** `POST /home-projects/{id}/assets/{assetId}/cover` (owner or editor): the project's cover now. */
export const ProjectCoverResult = z
  .object({ project_id: z.uuid(), cover_file_id: z.uuid(), cover_asset_id: z.uuid() })
  .strict();
export type ProjectCoverResult = z.infer<typeof ProjectCoverResult>;

/** `POST /collections/items/:id/save-to-project`: the picker's choice. */
export const SaveToProjectRequest = z.object({ project_id: z.uuid() }).strict();
export type SaveToProjectRequest = z.infer<typeof SaveToProjectRequest>;

export const SaveToProjectResult = z
  .object({ project_id: z.uuid(), asset_id: z.uuid(), already_present: z.boolean() })
  .strict();
export type SaveToProjectResult = z.infer<typeof SaveToProjectResult>;

/** `projects.max_members`: people on one project besides the owner; a target. */
export const ProjectMembersSetting = z.number().int().min(1).max(50);
