import { z } from './zod';

/**
 * Content library, Phase 1 skeleton (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY,
 * COMMUNITY_DATABASE_SCHEMA.md section 2; CONTENT_INGESTION_PIPELINE.md). Enums and the staff status
 * shape only; the library tables and routes arrive in Phase 3.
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
    /** `features.licensed_content`: licensed and editorial designs may be read (MB-6). */
    licensed_content: z.boolean(),
    /** `features.studio`: the Studio is on for members. */
    studio: z.boolean(),
    /** `features.community`: member posts and engagement. */
    community: z.boolean(),
  })
  .strict();
export type LibraryStatus = z.infer<typeof LibraryStatus>;
