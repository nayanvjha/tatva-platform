import { LicenceId } from './content';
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

/** `library_assets.content_kind`. `ai_concept` is refused by the service in this Part (D-TC-58). */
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
