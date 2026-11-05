import { FileSourceKind } from './files';
import { z } from './zod';

/**
 * MB-6 content operations (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/07): styles administration,
 * Ideas exclusion, duplicate hints in the image review queue, the rights record, removal requests
 * and staff tag removal. Admin realm only (`/api/v1/admin`); not part of the member OpenAPI.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();
const Slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug_format')
  .max(60);

// ---------------------------------------------------------------------------------------------
// Rights record (21/07 section 9.1, 21/08 A.1): the single definition. The API PATCH, J-12's
// completeness hold, the J-34 licence review and the dry-run script all import it from here.
// ---------------------------------------------------------------------------------------------

/**
 * Controlled licence list (21/07 section 9.1). NC and ND licences are never admitted. The last four
 * are content library agreements (D-TC-39), matching the `content_licences_type_ck` CHECK in 0031;
 * admin shapes only, no app parses this list.
 */
export const LicenceId = z.enum([
  'pixabay',
  'pexels',
  'unsplash',
  'cc-by-4.0',
  'cc-by-sa-4.0',
  'cc0',
  'pdm',
  'tatva-commission',
  'tatva-assignment',
  'written-licence',
  'contributor-agreement',
  'manufacturer-agreement',
  'creator-agreement',
]);
export type LicenceId = z.infer<typeof LicenceId>;

const httpsUrl = z
  .string()
  .url()
  .max(2000)
  .refine((u) => u.startsWith('https://') || u.startsWith('http://'), 'url_scheme');

export const RightsRecord = z
  .object({
    licence_id: LicenceId.optional(),
    /** The page URL, never the file URL. */
    source_url: httpsUrl.optional(),
    /** The provider's id, for re-verification and takedown matching. */
    source_id: z.string().trim().min(1).max(200).optional(),
    author: z.string().trim().min(1).max(200).optional(),
    author_url: httpsUrl.optional(),
    /** The exact attribution string the source requires. */
    attribution_text: z.string().trim().min(1).max(500).optional(),
    /** When the licence was verified. */
    pulled_at: isoInstant.optional(),
    expires_at: isoInstant.optional(),
    review_due_at: isoInstant.optional(),
    model_release: z
      .object({ present: z.boolean(), document_file_id: id.optional() })
      .strict()
      .optional(),
    /** Free text for counsel (no AI reference, trademark present, and so on). */
    restrictions: z.string().trim().min(1).max(1000).optional(),
    // Content library snapshot of the licence row, written when a library file is created (D-TC-40).
    /** The licence allows Tatva's AI features to read the image. */
    allowed_ai_features: z.boolean().optional(),
    /** The licence allows the image to train a model. */
    allowed_ai_training: z.boolean().optional(),
    /** The licence allows hotlinking only; such an asset never reaches `licensed` (D-TC-42). */
    hotlink_only: z.boolean().optional(),
    /** The `content_licences` row this record was copied from (`licence_id` stays the licence name). */
    licence_record_id: id.optional(),
  })
  .strict();
export type RightsRecord = z.infer<typeof RightsRecord>;

/** `PATCH /admin/files/{id}/rights`: the whole record (a replace, not a merge). */
export const UpdateFileRights = z.object({ rights: RightsRecord }).strict();
export type UpdateFileRights = z.infer<typeof UpdateFileRights>;

export const FileRightsResult = z
  .object({
    file_id: id,
    source_kind: FileSourceKind,
    rights: RightsRecord.nullable(),
    complete: z.boolean(),
    missing: z.array(z.string()),
    moderation_status: z.enum(['pending', 'approved', 'flagged', 'removed', 'not_applicable']),
  })
  .strict();
export type FileRightsResult = z.infer<typeof FileRightsResult>;

// ---------------------------------------------------------------------------------------------
// Styles administration (ADM-14 pattern; prompt 07 section 5.1)
// ---------------------------------------------------------------------------------------------

export const StyleStatus = z.enum(['draft', 'active', 'inactive']);
export type StyleStatus = z.infer<typeof StyleStatus>;

export const AdminStyle = z
  .object({
    id,
    slug: z.string(),
    name: z.string(),
    descriptor: z.string().nullable(),
    status: StyleStatus,
    sort_order: z.number().int(),
    replacement_id: id.nullable(),
    introduced_in: z.number().int(),
    retired_in: z.number().int().nullable(),
    /** Projects tagged with the style (any status), so staff see what a retire affects. */
    projects_count: z.number().int().min(0),
    updated_at: isoInstant,
  })
  .strict();
export type AdminStyle = z.infer<typeof AdminStyle>;

export const AdminStyleList = z.object({ data: z.array(AdminStyle) }).strict();
export type AdminStyleList = z.infer<typeof AdminStyleList>;

export const AdminStylesQuery = z.object({ status: StyleStatus.optional() }).strict();
export type AdminStylesQuery = z.infer<typeof AdminStylesQuery>;

export const CreateStyle = z
  .object({
    slug: Slug,
    name: z.string().trim().min(2).max(40),
    descriptor: z.string().trim().min(1).max(200).nullable().optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();
export type CreateStyle = z.infer<typeof CreateStyle>;

export const UpdateStyle = z
  .object({
    name: z.string().trim().min(2).max(40).optional(),
    descriptor: z.string().trim().min(1).max(200).nullable().optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change', path: ['name'] });
export type UpdateStyle = z.infer<typeof UpdateStyle>;

/** `POST /admin/taxonomy/styles/{id}/retire`: the replacement is required while projects use it. */
export const RetireStyle = z.object({ replacement_id: id.nullable().optional() }).strict();
export type RetireStyle = z.infer<typeof RetireStyle>;

// ---------------------------------------------------------------------------------------------
// Ideas exclusion and the staff Ideas list (prompt 07 section 5.2)
// ---------------------------------------------------------------------------------------------

export const IdeasExclusionResult = z
  .object({
    portfolio_image_id: id,
    excluded: z.boolean(),
    excluded_at: isoInstant.nullable(),
  })
  .strict();
export type IdeasExclusionResult = z.infer<typeof IdeasExclusionResult>;

export const AdminIdeasQuery = z
  .object({
    state: z.enum(['eligible', 'excluded']).default('eligible'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
  })
  .strict();
export type AdminIdeasQuery = z.infer<typeof AdminIdeasQuery>;

export const AdminIdeaTag = z
  .object({
    tag_id: id,
    name: z.string(),
    kind: z.string(),
    source: z.enum(['professional', 'confirmed']),
  })
  .strict();
export type AdminIdeaTag = z.infer<typeof AdminIdeaTag>;

export const AdminIdeaRow = z
  .object({
    portfolio_image_id: id,
    file_id: id,
    project_id: id,
    project_title: z.string(),
    professional_id: id,
    professional_name: z.string().nullable(),
    room_type: z.string().nullable(),
    styles: z.array(z.string()),
    tags: z.array(AdminIdeaTag),
    excluded_at: isoInstant.nullable(),
  })
  .strict();
export type AdminIdeaRow = z.infer<typeof AdminIdeaRow>;

export const AdminIdeaList = z
  .object({
    data: z.array(AdminIdeaRow),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
  })
  .strict();
export type AdminIdeaList = z.infer<typeof AdminIdeaList>;

// ---------------------------------------------------------------------------------------------
// Duplicate hints in the image review queue (prompt 07 section 5.3)
// ---------------------------------------------------------------------------------------------

export const DuplicateHint = z
  .object({
    file_id: id,
    kind: z.enum(['exact', 'near']),
    /** Hamming distance in bits; 0 for an exact match. */
    distance: z.number().int().min(0).max(64),
  })
  .strict();
export type DuplicateHint = z.infer<typeof DuplicateHint>;

// ---------------------------------------------------------------------------------------------
// Removal requests and takedown (prompt 07 section 5.5, 21/07 section 9.3)
// ---------------------------------------------------------------------------------------------

export const RemovalTargetKind = z.enum(['file', 'portfolio_project', 'board']);
export type RemovalTargetKind = z.infer<typeof RemovalTargetKind>;

export const RemovalKind = z.enum([
  'government_order',
  'ncii',
  'rights_holder',
  'owner_withdrawal',
  'other',
]);
export type RemovalKind = z.infer<typeof RemovalKind>;

export const RemovalStatus = z.enum(['open', 'acknowledged', 'resolved']);
export type RemovalStatus = z.infer<typeof RemovalStatus>;

export const RemovalResolution = z.enum(['removed', 'rejected_with_reason', 'withdrawn']);
export type RemovalResolution = z.infer<typeof RemovalResolution>;

export const CreateRemovalRequest = z
  .object({
    target_kind: RemovalTargetKind,
    target_id: id,
    kind: RemovalKind,
    /** The order or ticket number; required for a government order. */
    reference: z.string().trim().min(1).max(200).optional(),
    /** When the notice reached Tatva; defaults to now. Never in the future. */
    received_at: isoInstant.optional(),
  })
  .strict()
  .refine((r) => r.kind !== 'government_order' || r.reference !== undefined, {
    message: 'A government order needs its reference',
    path: ['reference'],
  });
export type CreateRemovalRequest = z.infer<typeof CreateRemovalRequest>;

export const ResolveRemovalRequest = z
  .object({
    resolution: RemovalResolution,
    /** Staff-only note; the member never sees it. */
    note: z.string().trim().min(1).max(1000).optional(),
  })
  .strict()
  .refine((r) => r.resolution !== 'rejected_with_reason' || r.note !== undefined, {
    message: 'A rejection needs a note',
    path: ['note'],
  });
export type ResolveRemovalRequest = z.infer<typeof ResolveRemovalRequest>;

export const RemovalRequest = z
  .object({
    id,
    target_kind: RemovalTargetKind,
    target_id: id,
    kind: RemovalKind,
    reference: z.string().nullable(),
    received_at: isoInstant,
    due_at: isoInstant,
    /** Rights-holder notices only: the acknowledgement clock (counsel to confirm the hours). */
    acknowledge_due_at: isoInstant.nullable(),
    acknowledged_at: isoInstant.nullable(),
    resolved_at: isoInstant.nullable(),
    resolution: RemovalResolution.nullable(),
    resolution_note: z.string().nullable(),
    status: RemovalStatus,
    /** Derived, never stored: `due_at` has passed and the request is not resolved. */
    overdue: z.boolean(),
    staff_id: id.nullable(),
    created_at: isoInstant,
  })
  .strict();
export type RemovalRequest = z.infer<typeof RemovalRequest>;

export const AdminRemovalQuery = z
  .object({ status: z.enum(['open', 'overdue', 'resolved']).optional() })
  .strict();
export type AdminRemovalQuery = z.infer<typeof AdminRemovalQuery>;

export const RemovalRequestList = z
  .object({
    data: z.array(RemovalRequest),
    /** Open and overdue right now, for the ADM-02 badge once ADM-02 exists. */
    overdue_count: z.number().int().min(0),
  })
  .strict();
export type RemovalRequestList = z.infer<typeof RemovalRequestList>;

// ---------------------------------------------------------------------------------------------
// Staff tag removal (prompt 07 section 5.7, OD-11 default)
// ---------------------------------------------------------------------------------------------

export const FileTagRemoveResult = z
  .object({ file_id: id, tag_id: id, removed: z.literal(true) })
  .strict();
export type FileTagRemoveResult = z.infer<typeof FileTagRemoveResult>;

// ---------------------------------------------------------------------------------------------
// Settings (prompt 07 section 7)
// ---------------------------------------------------------------------------------------------

/** `moderation.rights_ack_hours` and `moderation.rights_resolve_hours` (PROPOSED 24 and 72). */
export const RightsClockSetting = z
  .number()
  .int()
  .min(1)
  .max(24 * 30);
export type RightsClockSetting = z.infer<typeof RightsClockSetting>;
