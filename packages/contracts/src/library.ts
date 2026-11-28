import { LicenceId, RightsRecord } from './content';
import { FileSourceKind } from './files';
import { RoomType } from './portfolio';
import { z } from './zod';

/**
 * Content library (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY, COMMUNITY_DATABASE_SCHEMA.md
 * sections 2 and 3.6; CONTENT_INGESTION_PIPELINE.md). Phase 1 added the enums and the staff status
 * shape; Track C Part 3 (TC3.1) adds the row shapes of the four tables in migration 0031. Admin realm
 * only; no app parses these shapes.
 */

/**
 * The founder's thirteen library statuses, in order (`library_asset_status`). The allowed moves
 * between them are enforced on the server (COMMUNITY_API_SPECIFICATION.md section 10); only
 * `published` is ever shown to members.
 */
export const LibraryAssetStatus = z.enum([
  'research_reference',
  'awaiting_permission',
  'permission_granted',
  'licensed',
  'uploaded',
  'metadata_pending',
  'under_review',
  'approved',
  'published',
  'rejected',
  'expired',
  'takedown_requested',
  'removed',
]);
export type LibraryAssetStatus = z.infer<typeof LibraryAssetStatus>;

/** Where a library asset came from (`content_channel`). */
export const ContentChannel = z.enum([
  'licensed_provider',
  'professional',
  'manufacturer',
  'member',
  'ai_generated',
  'creator_direct',
  'tatva_editorial',
]);
export type ContentChannel = z.infer<typeof ContentChannel>;

/**
 * `GET /admin/studio/library/status` (staff): the switches the library console depends on. Booleans
 * only (D-TC-31).
 */
export const LibraryStatus = z
  .object({
    /**
     * `features.licensed_content`: library designs whose file comes from outside Tatva (file
     * `source_kind = 'licensed'`) may be read (MB-6, D-TC-47). Tatva-owned editorial designs need
     * only `features.studio`.
     */
    licensed_content: z.boolean(),
    /** `features.studio`: the Studio is on for members. */
    studio: z.boolean(),
    /** `features.community`: member posts and engagement. */
    community: z.boolean(),
  })
  .strict();
export type LibraryStatus = z.infer<typeof LibraryStatus>;

// ---------------------------------------------------------------------------------------------
// Row shapes of migration 0031 (TC3.1; D-TC-38 to D-TC-41). The routes that return them arrive in
// TC3.2; the names and nullability follow the SQL columns one for one.
// ---------------------------------------------------------------------------------------------

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const jsonObject = z.record(z.string(), z.unknown());

/** `content_sources.status`. */
export const ContentSourceStatus = z.enum(['active', 'paused', 'ended']);
export type ContentSourceStatus = z.infer<typeof ContentSourceStatus>;

/** `library_assets.content_kind`. `ai_concept` is accepted only under a Tatva licence (tatva-commission or
 * tatva-assignment), so the file is Tatva-owned and labelled "Made with Tatva AI" (D-AIC-01, which narrows
 * D-TC-58); every other AI source stays refused. */
export const LibraryContentKind = z.enum([
  'editorial',
  'product_photo',
  'designer_concept',
  'ai_concept',
]);
export type LibraryContentKind = z.infer<typeof LibraryContentKind>;

/** `library_asset_events.actor_type`. */
export const LibraryActorType = z.enum(['staff', 'system']);
export type LibraryActorType = z.infer<typeof LibraryActorType>;

/** One `content_sources` row. No contact column: contact details stay in the agreement (D-TC-38). */
export const LibrarySource = z
  .object({
    id,
    channel: ContentChannel,
    name: z.string().min(2).max(120),
    agreement_ref: z.string().max(200).nullable(),
    professional_id: id.nullable(),
    status: ContentSourceStatus,
    notes: z.string().max(2000).nullable(),
    created_by_staff: id.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type LibrarySource = z.infer<typeof LibrarySource>;

/**
 * One `content_licences` row. The terms never change after creation; only `expires_at` (earlier),
 * `review_due_at` and `takedown_contact` may be edited (D-TC-41).
 */
export const LibraryLicence = z
  .object({
    id,
    source_id: id,
    licence_type: LicenceId,
    rights_holder: z.string().min(2).max(200),
    creator_name: z.string().min(1).max(200).nullable(),
    original_source_url: z.string().max(2000).nullable(),
    allowed_display: z.boolean(),
    allowed_commercial: z.boolean(),
    allowed_edit: z.boolean(),
    allowed_ai_features: z.boolean(),
    allowed_ai_training: z.boolean(),
    attribution_required: z.boolean(),
    attribution_text: z.string().min(1).max(500).nullable(),
    attribution_url: z.string().max(2000).nullable(),
    hotlink_only: z.boolean(),
    starts_at: isoInstant,
    expires_at: isoInstant.nullable(),
    review_due_at: isoInstant,
    takedown_contact: z.string().max(200).nullable(),
    evidence_file_id: id.nullable(),
    created_by_staff: id.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type LibraryLicence = z.infer<typeof LibraryLicence>;

/** One `library_assets` row. `reference_url` is text only and is never fetched (D-TC-57). */
export const LibraryAsset = z
  .object({
    id,
    status: LibraryAssetStatus,
    source_id: id.nullable(),
    licence_id: id.nullable(),
    file_id: id.nullable(),
    reference_url: z.string().max(2000).nullable(),
    original_creator: z.string().max(200).nullable(),
    provider_asset_id: z.string().max(200).nullable(),
    title: z.string().min(3).max(80).nullable(),
    summary: z.string().min(1).max(280).nullable(),
    room_type: RoomType.nullable(),
    category_id: id.nullable(),
    research_notes: z.string().max(2000).nullable(),
    trend_label: z.string().max(60).nullable(),
    /** EC-007 (EC-A-07): inspiration tags; null means not tagged. */
    home_type_band: z
      .enum(['1bhk', '2bhk', '3bhk', '4bhk_plus', 'independent_house', 'villa'])
      .nullable(),
    budget_band: z.enum(['essential', 'comfort', 'premium', 'luxury']).nullable(),
    room_size_band: z.enum(['compact', 'medium', 'spacious']).nullable(),
    content_kind: LibraryContentKind,
    product: jsonObject.nullable(),
    /** Width, height, bytes, `duplicate_of` and import provenance. */
    quality: jsonObject.nullable(),
    /** The approve checklist (D-TC-44). */
    checklist: jsonObject.nullable(),
    studio_design_id: id.nullable(),
    approved_by_staff: id.nullable(),
    published_at: isoInstant.nullable(),
    expires_at: isoInstant.nullable(),
    removed_at: isoInstant.nullable(),
    created_by_staff: id.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type LibraryAsset = z.infer<typeof LibraryAsset>;

/** One `library_asset_events` row: append-only (no UPDATE or DELETE grant). */
export const LibraryAssetEvent = z
  .object({
    id: z.number().int().positive(),
    asset_id: id,
    from_status: LibraryAssetStatus.nullable(),
    to_status: LibraryAssetStatus,
    actor_type: LibraryActorType,
    staff_id: id.nullable(),
    reason: z.string().min(1).max(500),
    /** The checklist or the missing list; never free text from members. */
    details: jsonObject.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type LibraryAssetEvent = z.infer<typeof LibraryAssetEvent>;

// ---------------------------------------------------------------------------------------------
// Admin bodies and results (TC3.2; TC3-PLAN.md section 5.2, D-TC-42 to D-TC-45, D-TC-55,
// D-TC-57, D-TC-58). Every write takes `X-Action-Reason`.
// ---------------------------------------------------------------------------------------------

const page = z.coerce.number().int().min(1).max(1000).default(1);
const slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug_format')
  .max(60);
const httpUrl = z
  .string()
  .max(2000)
  .regex(/^https?:\/\//, 'url_scheme');
const httpsUrl = z
  .string()
  .max(2000)
  .regex(/^https:\/\//, 'url_scheme');
const text = (min: number, max: number) => z.string().trim().min(min).max(max);

/** `POST /admin/studio/library/sources`. `member` and `ai_generated` are refused (D-TC-58). */
export const CreateLibrarySource = z
  .object({
    channel: ContentChannel,
    name: text(2, 120),
    agreement_ref: text(1, 200).optional(),
    professional_id: id.optional(),
    notes: text(1, 2000).optional(),
  })
  .strict();
export type CreateLibrarySource = z.infer<typeof CreateLibrarySource>;

/** `PATCH /admin/studio/library/sources/{id}`: pause, end, notes, agreement reference. */
export const UpdateLibrarySource = z
  .object({
    status: ContentSourceStatus.optional(),
    notes: text(1, 2000).nullable().optional(),
    agreement_ref: text(1, 200).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'empty_patch');
export type UpdateLibrarySource = z.infer<typeof UpdateLibrarySource>;

export const LibrarySourceList = z.object({ data: z.array(LibrarySource) }).strict();
export type LibrarySourceList = z.infer<typeof LibrarySourceList>;

/**
 * `POST /admin/studio/library/licences`: the terms, fixed once written (D-TC-41). The type list
 * refuses NC and ND licences; Pinterest, Instagram and Houzz URLs answer `LIBRARY_CHANNEL_REFUSED`.
 */
export const CreateLibraryLicence = z
  .object({
    source_id: id,
    licence_type: LicenceId,
    rights_holder: text(2, 200),
    creator_name: text(1, 200).optional(),
    original_source_url: httpUrl.optional(),
    allowed_display: z.boolean().default(true),
    allowed_commercial: z.boolean(),
    allowed_edit: z.boolean(),
    allowed_ai_features: z.boolean().default(false),
    allowed_ai_training: z.boolean().default(false),
    attribution_required: z.boolean(),
    attribution_text: text(1, 500).optional(),
    attribution_url: httpsUrl.optional(),
    hotlink_only: z.boolean().default(false),
    starts_at: isoInstant.optional(),
    expires_at: isoInstant.optional(),
    review_due_at: isoInstant,
    takedown_contact: text(1, 200).optional(),
    evidence_file_id: id.optional(),
  })
  .strict()
  .refine((b) => !b.attribution_required || b.attribution_text !== undefined, {
    message: 'attribution_text_required',
    path: ['attribution_text'],
  });
export type CreateLibraryLicence = z.infer<typeof CreateLibraryLicence>;

/** `PATCH /admin/studio/library/licences/{id}`: only these; `expires_at` only earlier. */
export const UpdateLibraryLicence = z
  .object({
    expires_at: isoInstant.optional(),
    review_due_at: isoInstant.optional(),
    takedown_contact: text(1, 200).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'empty_patch');
export type UpdateLibraryLicence = z.infer<typeof UpdateLibraryLicence>;

export const LibraryLicencesQuery = z.object({ source_id: id.optional() }).strict();
export type LibraryLicencesQuery = z.infer<typeof LibraryLicencesQuery>;

export const LibraryLicenceList = z.object({ data: z.array(LibraryLicence) }).strict();
export type LibraryLicenceList = z.infer<typeof LibraryLicenceList>;

/**
 * `POST /admin/studio/library/assets`: a research reference (a URL kept as text, never fetched,
 * D-TC-57) or an asset straight into `licensed` on a source and licence.
 */
export const CreateLibraryAsset = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('research_reference'),
      reference_url: httpUrl.optional(),
      original_creator: text(1, 200).optional(),
      research_notes: text(1, 2000).optional(),
      trend_label: text(1, 60).optional(),
      room_type: RoomType.optional(),
      source_id: id.optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('licensed'),
      source_id: id,
      licence_id: id,
      content_kind: LibraryContentKind,
      provider_asset_id: text(1, 200).optional(),
      original_creator: text(1, 200).optional(),
      title: text(3, 80).optional(),
      summary: text(1, 280).optional(),
      room_type: RoomType.optional(),
    })
    .strict(),
]);
export type CreateLibraryAsset = z.infer<typeof CreateLibraryAsset>;

/**
 * `PATCH /admin/studio/library/assets/{id}`: metadata. `source_id` and `licence_id` only before
 * `licensed` (afterwards a new licence is a re-link); `expires_at` only earlier once published.
 */
export const UpdateLibraryAsset = z
  .object({
    title: text(3, 80).optional(),
    summary: text(1, 280).nullable().optional(),
    room_type: RoomType.nullable().optional(),
    category_slug: slug.optional(),
    content_kind: LibraryContentKind.optional(),
    product: jsonObject.nullable().optional(),
    research_notes: text(1, 2000).nullable().optional(),
    trend_label: text(1, 60).nullable().optional(),
    original_creator: text(1, 200).nullable().optional(),
    expires_at: isoInstant.nullable().optional(),
    source_id: id.optional(),
    licence_id: id.optional(),
    /** EC-007 (EC-A-07): inspiration tags; null clears one. */
    home_type_band: z
      .enum(['1bhk', '2bhk', '3bhk', '4bhk_plus', 'independent_house', 'villa'])
      .nullable()
      .optional(),
    budget_band: z.enum(['essential', 'comfort', 'premium', 'luxury']).nullable().optional(),
    room_size_band: z.enum(['compact', 'medium', 'spacious']).nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, 'empty_patch');
export type UpdateLibraryAsset = z.infer<typeof UpdateLibraryAsset>;

export const LibraryAssetsQuery = z
  .object({
    status: LibraryAssetStatus.optional(),
    channel: ContentChannel.optional(),
    source_id: id.optional(),
    category: slug.optional(),
    /** Published assets whose own or licence expiry falls within this many days. */
    expiring_days: z.coerce.number().int().min(1).max(90).optional(),
    page,
  })
  .strict();
export type LibraryAssetsQuery = z.infer<typeof LibraryAssetsQuery>;

/**
 * A page of assets. `counts` (TC3.5) holds every status's count under the same filters except
 * `status`, so the console's status tabs show their numbers (ADM-30).
 */
export const LibraryAssetList = z
  .object({
    data: z.array(LibraryAsset),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    counts: z.record(LibraryAssetStatus, z.number().int().min(0)),
  })
  .strict();
export type LibraryAssetList = z.infer<typeof LibraryAssetList>;

/** The asset's file as staff see it: state, size and the rights record with its verdict. */
export const LibraryAssetFile = z
  .object({
    id,
    source_kind: FileSourceKind,
    scan_status: z.enum(['pending', 'clean', 'blocked']),
    moderation_status: z.enum(['pending', 'approved', 'flagged', 'removed', 'not_applicable']),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    rights: RightsRecord.nullable(),
    rights_complete: z.boolean(),
    rights_missing: z.array(z.string()),
  })
  .strict();
export type LibraryAssetFile = z.infer<typeof LibraryAssetFile>;

/** `GET /admin/studio/library/assets/{id}`: the asset, its source, licence, file and history. */
export const LibraryAssetDetail = z
  .object({
    asset: LibraryAsset,
    source: LibrarySource.nullable(),
    licence: LibraryLicence.nullable(),
    file: LibraryAssetFile.nullable(),
    events: z.array(LibraryAssetEvent),
  })
  .strict();
export type LibraryAssetDetail = z.infer<typeof LibraryAssetDetail>;

/** The approve checklist (D-TC-44): people shown without a release is refused. */
export const LibraryChecklist = z
  .object({
    people_shown: z.boolean(),
    model_release: z.boolean(),
    no_watermark: z.boolean(),
    interior: z.boolean(),
    not_ai_stock: z.boolean(),
  })
  .strict();
export type LibraryChecklist = z.infer<typeof LibraryChecklist>;

/** `POST /admin/studio/library/assets/{id}/transition`. Refusal: 409 with `details.missing`. */
export const LibraryTransitionRequest = z
  .object({ to_status: LibraryAssetStatus, checklist: LibraryChecklist.optional() })
  .strict();
export type LibraryTransitionRequest = z.infer<typeof LibraryTransitionRequest>;

/** `POST /admin/studio/library/assets/{id}/relink`: new terms move the asset to `under_review`. */
export const LibraryRelinkRequest = z.object({ licence_id: id }).strict();
export type LibraryRelinkRequest = z.infer<typeof LibraryRelinkRequest>;

/** `POST /admin/studio/library/assets/{id}/upload`: a presigned upload of the library file. */
export const LibraryUploadRequest = z
  .object({
    mime: z.string().min(1).max(100),
    size_bytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'sha256_hex'),
  })
  .strict();
export type LibraryUploadRequest = z.infer<typeof LibraryUploadRequest>;

/** `library.min_long_edge` (seed 023, CP-18, PROPOSED): editorial content uses `editorial`. */
export const LibraryMinLongEdgeSetting = z
  .object({ feed: z.number().int().min(1), editorial: z.number().int().min(1) })
  .strict();
export type LibraryMinLongEdgeSetting = z.infer<typeof LibraryMinLongEdgeSetting>;

/** `library.import` (seed 023, PROPOSED): the J-36 cap per run. */
export const LibraryImportSetting = z
  .object({ max_per_run: z.number().int().min(1).max(200) })
  .strict();
export type LibraryImportSetting = z.infer<typeof LibraryImportSetting>;

// ---------------------------------------------------------------------------------------------
// The import job J-36 (TC3.4; D-TC-51). Super admin only. It refuses production always and refuses
// while `features.licensed_content` is off; only a fixture adapter exists in this Part, so no
// provider is ever called and no external image is ever fetched.
// ---------------------------------------------------------------------------------------------

/** Licence types an import may run under: the dry-run allowlist without the Tatva licences. */
export const LIBRARY_IMPORT_LICENCES = [
  'pixabay',
  'pexels',
  'unsplash',
  'cc-by-4.0',
  'cc-by-sa-4.0',
  'cc0',
  'pdm',
] as const;

/** Why an import was refused (`LIBRARY_IMPORT_REFUSED.details.reason`, and the J-36 run result). */
export const LibraryImportRefusal = z.enum([
  'production',
  'licensed_content_off',
  'source_not_found',
  'source_not_provider',
  'source_not_active',
  'never_list',
  'licence_not_found',
  'licence_source_mismatch',
  'licence_hotlink_only',
  'licence_display_not_allowed',
  'licence_commercial_not_allowed',
  'licence_expired',
  'licence_not_started',
  'licence_type_not_allowed',
  'no_adapter',
  'pace',
]);
export type LibraryImportRefusal = z.infer<typeof LibraryImportRefusal>;

/** `POST /admin/studio/library/import`: up to ten search terms; the cap never exceeds the setting. */
export const LibraryImportRequest = z
  .object({
    source_id: id,
    licence_id: id,
    queries: z.array(z.string().trim().min(1).max(60)).min(1).max(10),
    cap: z.number().int().min(1).max(200).optional(),
  })
  .strict();
export type LibraryImportRequest = z.infer<typeof LibraryImportRequest>;

/** 202: the run was queued; its result is the `library.import_run` audit row. */
export const LibraryImportStarted = z.object({ run_id: id }).strict();
export type LibraryImportStarted = z.infer<typeof LibraryImportStarted>;

// ---------------------------------------------------------------------------------------------
// Bulk moves, duplicates and the duplicate mark (TC3.5; D-TC-55, D-TC-54). Admin realm only.
// ---------------------------------------------------------------------------------------------

/**
 * `POST /admin/studio/library/assets/bulk` (Operations, reason C1): a category or a status move on
 * up to 200 assets, each in its own transaction along the same graph as one move. A move that
 * needs a new licence (a re-link) or the approve checklist is refused for that id; the rest go on.
 */
export const LibraryBulkRequest = z
  .object({
    ids: z
      .array(id)
      .min(1)
      .max(200)
      .refine((ids) => new Set(ids).size === ids.length, 'duplicate_ids'),
    category_slug: slug.optional(),
    to_status: LibraryAssetStatus.optional(),
  })
  .strict()
  .refine((b) => b.category_slug !== undefined || b.to_status !== undefined, 'empty_bulk');
export type LibraryBulkRequest = z.infer<typeof LibraryBulkRequest>;

/** One id's result: its status after the request, or the error code and missing items. */
export const LibraryBulkItem = z
  .object({
    id,
    ok: z.boolean(),
    status: LibraryAssetStatus.nullable(),
    code: z.string().nullable(),
    missing: z.array(z.string()),
  })
  .strict();
export type LibraryBulkItem = z.infer<typeof LibraryBulkItem>;

export const LibraryBulkResult = z
  .object({
    data: z.array(LibraryBulkItem),
    done: z.number().int().min(0),
    refused: z.number().int().min(0),
  })
  .strict();
export type LibraryBulkResult = z.infer<typeof LibraryBulkResult>;

/** What a library file matched: another library file, a portfolio file or removed content. */
export const LibraryDuplicateOther = z.enum(['library', 'portfolio', 'removed']);
export type LibraryDuplicateOther = z.infer<typeof LibraryDuplicateOther>;

/**
 * One pair from `GET /admin/studio/library/duplicates`: `exact` is the same sha256, `near` a pHash
 * within `media.phash_hamming_max` bits. `other_id` is the other file, or the removed fingerprint.
 * `marked` says the asset carries `quality.duplicate_of`, which holds the approve move.
 */
export const LibraryDuplicate = z
  .object({
    asset_id: id,
    asset_status: LibraryAssetStatus,
    asset_title: z.string().nullable(),
    file_id: id,
    other_kind: LibraryDuplicateOther,
    other_id: id,
    other_asset_id: id.nullable(),
    match: z.enum(['exact', 'near']),
    distance: z.number().int().min(0).max(64),
    marked: z.boolean(),
  })
  .strict();
export type LibraryDuplicate = z.infer<typeof LibraryDuplicate>;

export const LibraryDuplicatesQuery = z.object({ page }).strict();
export type LibraryDuplicatesQuery = z.infer<typeof LibraryDuplicatesQuery>;

export const LibraryDuplicateList = z
  .object({
    data: z.array(LibraryDuplicate),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
  })
  .strict();
export type LibraryDuplicateList = z.infer<typeof LibraryDuplicateList>;
