import { z } from './zod';

/**
 * Portfolio (08 §2.8, SRS §13; P6-PLAN §5 as amended by P6-PLAN-ADDENDUM). The owner's routes
 * live under `/professionals/me/portfolio-projects`. Every image stays in the private bucket
 * (D-RW-03): `thumb_url` and `display_url` are 5-minute signed links for the owner only. Public
 * links for visible images are handed out by the P8 public routes, never by these.
 */
const isoInstant = z.iso.datetime({ offset: false });

/** Lengths and counts fixed by 07 §3.6.2 and §3.6.3 (also enforced by database CHECKs). */
export const PORTFOLIO_LIMITS = {
  title_min: 3,
  title_max: 80,
  description_max: 600,
  caption_max: 300,
  services_max: 20,
  images_per_project_max: 20,
  year_min: 1980,
} as const;

export const RoomType = z.enum([
  'living',
  'bedroom',
  'master_bedroom',
  'kids_bedroom',
  'kitchen',
  'dining',
  'bathroom',
  'balcony',
  'study',
  'pooja',
  'foyer',
  'utility',
  'other',
]);
export type RoomType = z.infer<typeof RoomType>;

export const PortfolioStatus = z.enum(['draft', 'published', 'hidden', 'held_for_review']);
export type PortfolioStatus = z.infer<typeof PortfolioStatus>;

/** 422 `CANNOT_PUBLISH` `details.reasons`: every unmet rule is returned together (PORTFOLIO-009). */
export const CannotPublishReason = z.enum([
  'NO_IMAGE',
  'IMAGES_NOT_READY',
  'RIGHTS_NOT_CONFIRMED',
  'TITLE_INVALID',
  'MODERATION_HIDDEN',
]);
export type CannotPublishReason = z.infer<typeof CannotPublishReason>;

/**
 * Why a project is not visible to homeowners: the project's own state first, then the owner's
 * `PublicReason` (the same five values as `professionals.ts`, listed here to avoid an import
 * cycle; a contracts test keeps the two in step).
 */
export const ProjectPublicReason = z.enum([
  'draft',
  'hidden',
  'held_for_review',
  'removed_by_tatva',
  'not_verified',
  'verification_suspended',
  'account_suspended',
  'deletion_pending',
  'no_active_category',
]);
export type ProjectPublicReason = z.infer<typeof ProjectPublicReason>;

/** Floating point slack for `x + w <= 1` after the app's normalisation. */
const EDGE = 1e-6;

/** Normalised crop of the original, 0 to 1 on each axis. */
export const ImageCrop = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().gt(0).max(1),
    h: z.number().gt(0).max(1),
    aspect: z.enum(['4:3', '1:1']),
  })
  .strict()
  .refine((c) => c.x + c.w <= 1 + EDGE, { message: 'crop_out_of_bounds', path: ['w'] })
  .refine((c) => c.y + c.h <= 1 + EDGE, { message: 'crop_out_of_bounds', path: ['h'] });
export type ImageCrop = z.infer<typeof ImageCrop>;

/**
 * One derived stage per image (P6-N3), so the rule lives on the server and the app maps it to
 * the sheet's in-tile states:
 * - `checking`: upload complete, the worker has not finished (`scan_status = pending`).
 * - `waiting_for_review`: clean and metadata-free, waiting for staff (`moderation_status = pending`).
 * - `held`: flagged by an automated moderator.
 * - `removed`: removed by Tatva (staff decision).
 * - `blocked`: the worker refused the file.
 * - `ready`: clean, metadata removed, approved and not hidden by moderation (publishable).
 */
export const ImageStage = z.enum([
  'checking',
  'waiting_for_review',
  'held',
  'removed',
  'blocked',
  'ready',
]);
export type ImageStage = z.infer<typeof ImageStage>;

export const PortfolioImageFileState = z
  .object({
    scan_status: z.enum(['pending', 'clean', 'blocked']),
    moderation_status: z.enum(['pending', 'approved', 'flagged', 'removed', 'not_applicable']),
    ready: z.boolean(),
    stage: ImageStage,
  })
  .strict();
export type PortfolioImageFileState = z.infer<typeof PortfolioImageFileState>;

/** Before and after pairing. Always null while `features.portfolio.pairing` is off (D-P6-03). */
export const ImagePair = z
  .object({ key: z.uuid(), role: z.enum(['before', 'after']), with_image_id: z.uuid() })
  .strict();
export type ImagePair = z.infer<typeof ImagePair>;

export const PortfolioImage = z
  .object({
    id: z.uuid(),
    file_id: z.uuid(),
    caption: z.string().nullable(),
    crop: ImageCrop.nullable(),
    pair: ImagePair.nullable(),
    sort_order: z.number().int(),
    file_state: PortfolioImageFileState,
    /** Hidden by staff (`portfolio_images.moderation_hidden_at`, P14). */
    hidden: z.boolean(),
    is_cover: z.boolean(),
    /**
     * Owner links (D-P6-04 as amended by P6-N14): 5-minute signed links for stages
     * `waiting_for_review`, `held` and `ready`; null for `checking`, `removed` and `blocked`.
     * Refetch rather than store.
     */
    thumb_url: z.string().nullable(),
    display_url: z.string().nullable(),
  })
  .strict();
export type PortfolioImage = z.infer<typeof PortfolioImage>;

const Tag = z.object({ id: z.uuid(), name: z.string() }).strict();

/** List item for the owner (08 §2.8): P-13 cards, P-07 work section, `ProfessionalSelf`. */
export const PortfolioProjectOwn = z
  .object({
    id: z.uuid(),
    title: z.string(),
    status: PortfolioStatus,
    /** "Removed by Tatva": `moderation_hidden_at` is set (status is then `hidden`). */
    moderation_hidden: z.boolean(),
    public: z.boolean(),
    public_reason: ProjectPublicReason.nullable(),
    /** Owner thumb link of the effective cover, or null (no ready cover). */
    cover_image_url: z.string().nullable(),
    room_type: RoomType.nullable(),
    locality: Tag.nullable(),
    year: z.number().int().nullable(),
    image_count: z.number().int().min(0),
    ready_image_count: z.number().int().min(0),
    held_image_count: z.number().int().min(0),
    /** Stages `checking` and `waiting_for_review` ("{m} being checked", P6-N4). */
    checking_image_count: z.number().int().min(0),
    ai_edited: z.boolean(),
    rights_confirmed: z.boolean(),
    sort_order: z.number().int(),
    /** Both carry `portfolio_projects.published_at`, set once at first publication (G-21, D-P6-01). */
    first_published_at: isoInstant.nullable(),
    published_at: isoInstant.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type PortfolioProjectOwn = z.infer<typeof PortfolioProjectOwn>;

export const PortfolioProjectList = z.object({ data: z.array(PortfolioProjectOwn) }).strict();
export type PortfolioProjectList = z.infer<typeof PortfolioProjectList>;

/** GET, POST and PATCH answer with the whole project (P-14). */
export const PortfolioProjectDetail = z
  .object({
    id: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    category: Tag,
    /** False when the owner no longer holds the project's category: P-14 asks for another. */
    category_held: z.boolean(),
    services: z.array(Tag),
    room_type: RoomType.nullable(),
    locality: Tag.nullable(),
    year: z.number().int().nullable(),
    ai_edited: z.boolean(),
    rights_confirmed: z.boolean(),
    status: PortfolioStatus,
    moderation_hidden: z.boolean(),
    public: z.boolean(),
    public_reason: ProjectPublicReason.nullable(),
    /** The effective cover: the chosen image while it is ready, else the first ready image. */
    cover_image_id: z.uuid().nullable(),
    images: z.array(PortfolioImage),
    publishable: z.boolean(),
    unmet_reasons: z.array(CannotPublishReason),
    first_published_at: isoInstant.nullable(),
    published_at: isoInstant.nullable(),
    created_at: isoInstant,
    updated_at: isoInstant,
  })
  .strict();
export type PortfolioProjectDetail = z.infer<typeof PortfolioProjectDetail>;

const Title = z.string().min(PORTFOLIO_LIMITS.title_min).max(PORTFOLIO_LIMITS.title_max);
const Description = z.string().max(PORTFOLIO_LIMITS.description_max);
const ServiceIds = z.array(z.uuid()).max(PORTFOLIO_LIMITS.services_max);
/** The upper bound is the database's; the API refuses a year after the current IST year. */
const Year = z.number().int().min(PORTFOLIO_LIMITS.year_min).max(2100);
const Caption = z.string().max(PORTFOLIO_LIMITS.caption_max);

/** POST /professionals/me/portfolio-projects (Idempotency-Key required). */
export const CreatePortfolioProject = z
  .object({
    title: Title,
    /** Defaults to the primary category; must be one the owner holds (422 `CATEGORY_NOT_HELD`). */
    category_id: z.uuid().optional(),
    service_ids: ServiceIds.optional(),
    room_type: RoomType.optional(),
    locality_id: z.uuid().optional(),
    year: Year.optional(),
    description: Description.optional(),
    ai_edited: z.boolean().optional(),
    rights_confirmed: z.boolean().optional(),
  })
  .strict();
export type CreatePortfolioProject = z.infer<typeof CreatePortfolioProject>;

/** PATCH /professionals/me/portfolio-projects/{id}: fields, cover, rights and status. */
export const UpdatePortfolioProject = z
  .object({
    title: Title.optional(),
    category_id: z.uuid().optional(),
    service_ids: ServiceIds.optional(),
    room_type: RoomType.nullable().optional(),
    locality_id: z.uuid().nullable().optional(),
    year: Year.nullable().optional(),
    description: Description.nullable().optional(),
    ai_edited: z.boolean().optional(),
    rights_confirmed: z.boolean().optional(),
    cover_image_id: z.uuid().nullable().optional(),
    /** `held_for_review` is set by Tatva only. */
    status: z.enum(['draft', 'published', 'hidden']).optional(),
    /**
     * MB-4 Ideas tagging: at most two active styles (422 `STYLE_LIMIT`, `STYLE_NOT_ACTIVE`); the
     * whole set is replaced. Read back with GET .../{id}/ideas-tags (the project response is not
     * widened, so installed builds that parse it strictly keep working, D-MB4-06).
     */
    style_ids: z.array(z.uuid()).max(2).optional(),
    /** MB-4: the "Show in Ideas" switch (on by default). */
    show_in_ideas: z.boolean().optional(),
    /**
     * EC-007: the project's inspiration tags (home type, budget, room size); null clears one. Read
     * back with GET .../{id}/inspiration-tags (the project response is not widened).
     */
    home_type_band: z
      .enum(['1bhk', '2bhk', '3bhk', '4bhk_plus', 'independent_house', 'villa'])
      .nullable()
      .optional(),
    budget_band: z.enum(['essential', 'comfort', 'premium', 'luxury']).nullable().optional(),
    room_size_band: z.enum(['compact', 'medium', 'spacious']).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at_least_one_field');
export type UpdatePortfolioProject = z.infer<typeof UpdatePortfolioProject>;

const PairInput = z.object({ role: z.enum(['before', 'after']), with_image_id: z.uuid() }).strict();

/** POST /professionals/me/portfolio-projects/{id}/images (Idempotency-Key required). */
export const AddPortfolioImage = z
  .object({
    file_id: z.uuid(),
    caption: Caption.optional(),
    crop: ImageCrop.optional(),
    /** Refused with 422 `PAIR_INVALID` `pairing_not_available` while pairing is off. */
    pair: PairInput.optional(),
  })
  .strict();
export type AddPortfolioImage = z.infer<typeof AddPortfolioImage>;

/** PATCH /professionals/me/portfolio-projects/{id}/images/{imageId}. */
export const UpdatePortfolioImage = z
  .object({
    caption: Caption.nullable().optional(),
    crop: ImageCrop.nullable().optional(),
    pair: PairInput.nullable().optional(),
    /** MB-4: the photo's own room; null falls back to the project's room in Ideas. */
    room_type: RoomType.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at_least_one_field');
export type UpdatePortfolioImage = z.infer<typeof UpdatePortfolioImage>;

/** The image and, once pairing ships, its partner. */
export const UpdatePortfolioImageResult = z.object({ images: z.array(PortfolioImage) }).strict();
export type UpdatePortfolioImageResult = z.infer<typeof UpdatePortfolioImageResult>;

/** PATCH .../images/order: every image of the project exactly once (else 409 `ORDER_MISMATCH`). */
export const PortfolioImageOrder = z
  .object({
    image_ids: z
      .array(z.uuid())
      .min(1)
      .max(PORTFOLIO_LIMITS.images_per_project_max)
      .refine((ids) => new Set(ids).size === ids.length, 'duplicate_ids'),
  })
  .strict();
export type PortfolioImageOrder = z.infer<typeof PortfolioImageOrder>;

/** DELETE .../images/{imageId}?then_status=: what to do when the last visible photo goes. */
export const DeleteImageQuery = z
  .object({ then_status: z.enum(['draft', 'hidden']).optional() })
  .strict();
export type DeleteImageQuery = z.infer<typeof DeleteImageQuery>;

/** `details` of 422 `CANNOT_PUBLISH`. */
export const CannotPublishDetails = z
  .object({ reasons: z.array(CannotPublishReason).min(1) })
  .strict();
export type CannotPublishDetails = z.infer<typeof CannotPublishDetails>;

/**
 * `settings.features.portfolio` (seed 004). Extra keys are kept, so a switch added later by ops
 * never breaks the read.
 */
export const PortfolioFeaturesSetting = z.object({ pairing: z.boolean() }).passthrough();
export type PortfolioFeaturesSetting = z.infer<typeof PortfolioFeaturesSetting>;

/** `settings.limits.portfolio` (seed 001). Extra keys are kept, as for `limits.professional`. */
export const PortfolioLimitsSetting = z
  .object({
    max_images_per_project: z.number().int().min(1),
    max_upload_bytes: z.number().int().min(1),
    description_max: z.number().int().min(1),
  })
  .passthrough();
export type PortfolioLimitsSetting = z.infer<typeof PortfolioLimitsSetting>;

/**
 * GET /professionals/me/portfolio-projects/{id}/ideas-tags (MB-4, P-14): the owner's Ideas tagging
 * state. A separate read so `PortfolioProjectDetail` is not widened (D-MB4-06).
 */
export const PortfolioIdeasTags = z
  .object({
    style_ids: z.array(z.uuid()).max(2),
    show_in_ideas: z.boolean(),
    images: z.array(z.object({ id: z.uuid(), room_type: RoomType.nullable() }).strict()),
  })
  .strict();
export type PortfolioIdeasTags = z.infer<typeof PortfolioIdeasTags>;
