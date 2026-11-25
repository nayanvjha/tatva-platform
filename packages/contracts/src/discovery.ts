import { ImageCrop, ImagePair, RoomType } from './portfolio';
import { ConversationStatus, ConversationSummary } from './conversations';
import { CategoryRef, LocalityRef, PublicImage, ServiceRef } from './refs';
import { VerificationDocType } from './verification';
import { z } from './zod';

/**
 * P8 Discovery and public web (08 §2.5, §2.16; SRS DISCOVERY-001 to 021, SEO-001 to 011;
 * P8-PLAN §5). Public payloads carry only public fields (PROFILE-017): never a phone number,
 * email, GSTIN, COA number, document, reference, score, rating, price or private file key.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

/** A category or locality given by id or slug (both are lower-case `[a-z0-9-]`). */
const SlugOrId = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

// ---------------------------------------------------------------------------------------------
// Settings (07 §8.5)

/** `discovery.search`: pg_trgm thresholds (DISCOVERY-002, seed 001). */
export const DiscoverySearchSetting = z
  .object({
    similarity_threshold: z.number().min(0).max(1),
    word_similarity_threshold: z.number().min(0).max(1),
  })
  .strict();
export type DiscoverySearchSetting = z.infer<typeof DiscoverySearchSetting>;

/** `discovery.launch`: categories listed only from this many public professionals (D-P8-07). */
export const DiscoveryLaunchSetting = z
  .object({ min_public_per_category: z.number().int().min(0) })
  .strict();
export type DiscoveryLaunchSetting = z.infer<typeof DiscoveryLaunchSetting>;

/** `discovery.timeouts`: statement timeout for discovery reads (DISCOVERY-017, D-P8-13). */
export const DiscoveryTimeoutsSetting = z
  .object({ statement_ms: z.number().int().min(100).max(30_000) })
  .strict();
export type DiscoveryTimeoutsSetting = z.infer<typeof DiscoveryTimeoutsSetting>;

// ---------------------------------------------------------------------------------------------
// Search text (DISCOVERY-002)

/** NFC, trim, lower case, internal whitespace collapsed (08 §2.5 VALIDATION). */
export function normaliseSearchText(raw: string): string {
  return raw.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Six or more consecutive digits: phone numbers are never searched (rule `digits_not_allowed`). */
export function hasDigitRun(text: string): boolean {
  return /[0-9]{6,}/.test(text);
}

/** The search text after normalisation: 2 to 100 characters, no run of 6 digits. */
export const SearchText = z
  .string()
  .max(400)
  .transform(normaliseSearchText)
  .pipe(
    z
      .string()
      .min(2)
      .max(100)
      .refine((t) => !hasDigitRun(t), { message: 'digits_not_allowed' }),
  );

export const YearsMin = z.union([z.literal(3), z.literal(5), z.literal(10)]);
export type YearsMin = z.infer<typeof YearsMin>;

export const DISCOVERY_PAGE = { default: 20, max: 50, max_localities: 5 } as const;

// ---------------------------------------------------------------------------------------------
// Requests

/**
 * Query of `GET /professionals`: structured filters only (MVP-D-077). Unknown keys, including
 * `q` and `availability`, are refused with 400 (`.strict()`). `locality` repeats up to 5.
 */
export const ListProfessionalsQuery = z
  .object({
    category: SlugOrId.optional(),
    locality: z
      .union([SlugOrId, z.array(SlugOrId)])
      .transform((v) => (Array.isArray(v) ? v : [v]))
      .pipe(z.array(SlugOrId).max(DISCOVERY_PAGE.max_localities))
      .optional(),
    years_min: z
      .enum(['3', '5', '10'])
      .transform((v) => Number(v) as YearsMin)
      .optional(),
    count_only: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.coerce.number().int().min(1).max(DISCOVERY_PAGE.max).optional(),
  })
  .strict();
export type ListProfessionalsQuery = z.infer<typeof ListProfessionalsQuery>;

/** Body of `POST /professionals/search`: the text travels only here (08 §2.5). */
export const SearchProfessionalsBody = z
  .object({
    q: SearchText,
    category: SlugOrId.optional(),
    locality: z.array(SlugOrId).max(DISCOVERY_PAGE.max_localities).optional(),
    years_min: YearsMin.optional(),
    count_only: z.boolean().optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z.number().int().min(1).max(DISCOVERY_PAGE.max).optional(),
  })
  .strict();
export type SearchProfessionalsBody = z.infer<typeof SearchProfessionalsBody>;

/** Path of `GET /professionals/{slug}` (SEO-001). Reserved slugs answer 404 like unknown ones. */
export const PublicSlug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
/**
 * Slugs that never name a professional (SEO-001): `me`, `search`, anything starting `former-`,
 * and `requirements`, a route of its own under `/professionals` (D-P8-63).
 */
export const RESERVED_SLUGS = ['me', 'search', 'requirements'] as const;
export function isReservedSlug(slug: string): boolean {
  return (RESERVED_SLUGS as readonly string[]).includes(slug) || slug.startsWith('former-');
}

// ---------------------------------------------------------------------------------------------
// Shared parts

export { CategoryRef, LocalityRef, PublicImage, ServiceRef } from './refs';

// ---------------------------------------------------------------------------------------------
// Lists (H-30, H-31, H-10 rail)

/** One result card (DISCOVERY-007). `first_reply_median_s` only after 10 enquiries. */
export const ProfessionalCard = z
  .object({
    id,
    slug: z.string(),
    display_name: z.string(),
    business_name: z.string().nullable(),
    primary_category: CategoryRef,
    categories: z.array(CategoryRef),
    localities: z.array(LocalityRef),
    years_experience: z.number().int().min(0).nullable(),
    cover: PublicImage.nullable(),
    verified_at: isoInstant,
    first_reply_median_s: z.number().int().min(0).nullable(),
    /** First-open (0.33.0, D-FO-01): a labelled staging sample; the app and web show "Sample". */
    is_sample: z.boolean(),
  })
  .strict();
export type ProfessionalCard = z.infer<typeof ProfessionalCard>;

export const MatchedKind = z.enum(['category', 'locality', 'professional_name', 'service', 'none']);
export type MatchedKind = z.infer<typeof MatchedKind>;

export const DiscoveryMatch = z
  .object({
    matched_kind: MatchedKind,
    matched_category_id: id.nullable(),
    matched_service_id: id.nullable(),
    matched_locality_id: id.nullable(),
  })
  .strict();
export type DiscoveryMatch = z.infer<typeof DiscoveryMatch>;

/** Zero results never dead-end (DISCOVERY-008, MVP-D-058; "related" as D-P8-10). */
export const DiscoverySuggestions = z
  .object({
    related_categories: z
      .array(CategoryRef.extend({ count: z.number().int().positive() }).strict())
      .max(5),
    all_gurugram: z
      .object({ count: z.number().int().min(0) })
      .strict()
      .nullable(),
  })
  .strict();
export type DiscoverySuggestions = z.infer<typeof DiscoverySuggestions>;

/**
 * First page only. `ordering_explained` is the server's published ordering text (DISCOVERY-004);
 * null makes the app show the "text missing" state rather than invent one.
 */
export const DiscoveryMeta = z
  .object({
    ordering_explained: z.string().nullable(),
    result_count: z.number().int().min(0),
    match: DiscoveryMatch,
    suggestions: DiscoverySuggestions.nullable(),
  })
  .strict();
export type DiscoveryMeta = z.infer<typeof DiscoveryMeta>;

export const ProfessionalList = z
  .object({
    data: z.array(ProfessionalCard),
    next_cursor: z.string().nullable(),
    meta: DiscoveryMeta.nullable(),
  })
  .strict();
export type ProfessionalList = z.infer<typeof ProfessionalList>;

export const ProfessionalCount = z.object({ count: z.number().int().min(0) }).strict();
export type ProfessionalCount = z.infer<typeof ProfessionalCount>;

// ---------------------------------------------------------------------------------------------
// Profile (H-32, H-33, WEB-PROFILE)

/** One check H-33 lists (D-P8-50): its own date, or null to fall back to the verification month. */
export const PublicCheck = z
  .object({
    kind: z.enum(['gov_photo_id', 'business_proof', 'references', 'coa']),
    doc_type: VerificationDocType.nullable(),
    count: z.number().int().positive().nullable(),
    checked_at: isoInstant.nullable(),
  })
  .strict();
export type PublicCheck = z.infer<typeof PublicCheck>;

/** `VerificationFacts` (P7) plus the per-check rows H-33 draws (D-P8-50). */
export const PublicVerification = z
  .object({
    verified_at: isoInstant,
    checked_doc_types: z.array(VerificationDocType),
    coa_checked_at: isoInstant.nullable(),
    references_confirmed: z.number().int().min(0),
    checks: z.array(PublicCheck),
  })
  .strict();
export type PublicVerification = z.infer<typeof PublicVerification>;

export const ContactDisabledReason = z.enum([
  'blocked',
  'declined_wait',
  'own_profile',
  'account_restricted',
]);
export type ContactDisabledReason = z.infer<typeof ContactDisabledReason>;

/**
 * Signed-in callers only (08 §2.5). Saved professionals and follow are cut (MVP-D-119), so
 * `saved` and `following` are false. The conversation fields describe the viewer's conversation
 * with this professional, filled for a signed-in homeowner since P9 (D-P8-19).
 */
export const ProfileViewer = z
  .object({
    is_self: z.boolean(),
    saved: z.boolean().nullable(),
    conversation_id: id.nullable(),
    conversation_status: ConversationStatus.nullable(),
    can_contact: z.boolean(),
    contact_disabled_reason: ContactDisabledReason.nullable(),
    reenquiry_after: isoInstant.nullable(),
    following: z.boolean(),
    /** When the viewer reported this professional, while the report is open (D-P10-25). */
    reported_at: isoInstant.nullable(),
  })
  .strict();
export type ProfileViewer = z.infer<typeof ProfileViewer>;

export const PublicProjectSummary = z
  .object({
    id,
    title: z.string(),
    room_type: RoomType.nullable(),
    cover: PublicImage.nullable(),
    image_count: z.number().int().min(0),
    ai_edited: z.boolean(),
    first_published_at: isoInstant,
  })
  .strict();
export type PublicProjectSummary = z.infer<typeof PublicProjectSummary>;

export const ProfessionalProfile = z
  .object({
    id,
    slug: z.string(),
    display_name: z.string(),
    business_name: z.string().nullable(),
    headline: z.string().nullable(),
    bio: z.string().nullable(),
    primary_category: CategoryRef,
    categories: z.array(CategoryRef),
    services: z.array(ServiceRef),
    localities: z.array(LocalityRef),
    years_experience: z.number().int().min(0).nullable(),
    team_size: z.number().int().min(1).nullable(),
    cover: PublicImage.nullable(),
    verification: PublicVerification,
    first_reply_median_s: z.number().int().min(0).nullable(),
    projects: z.array(PublicProjectSummary),
    share_url: z.string().min(1),
    viewer: ProfileViewer.nullable(),
    /** First-open (0.33.0, D-FO-01): a labelled staging sample; the app and web show "Sample". */
    is_sample: z.boolean(),
  })
  .strict();
export type ProfessionalProfile = z.infer<typeof ProfessionalProfile>;

/** Body of the 301 for a previous slug (SEO-001, D-P8-18). */
export const CanonicalSlug = z.object({ canonical_slug: z.string() }).strict();
export type CanonicalSlug = z.infer<typeof CanonicalSlug>;

// ---------------------------------------------------------------------------------------------
// Project (H-34, the web project page)

export const PublicProjectImage = z
  .object({
    id,
    file_id: id,
    url: z.string().min(1),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    alt: z.string(),
    caption: z.string().nullable(),
    crop: ImageCrop.nullable(),
    pair: ImagePair.nullable(),
  })
  .strict();
export type PublicProjectImage = z.infer<typeof PublicProjectImage>;

/**
 * The signed-in viewer's relation to a project (H-34, P10): contact is off across a block
 * (MVP-D-041, D-P10-14) and the reporter sees their own open report (D-P10-25). Null for guests
 * and the public web.
 */
export const ProjectViewer = z
  .object({
    is_self: z.boolean(),
    can_contact: z.boolean(),
    contact_disabled_reason: ContactDisabledReason.nullable(),
    reported_at: isoInstant.nullable(),
  })
  .strict();
export type ProjectViewer = z.infer<typeof ProjectViewer>;

export const PortfolioProjectPublic = z
  .object({
    id,
    title: z.string(),
    room_type: RoomType.nullable(),
    locality: LocalityRef.nullable(),
    year: z.number().int().nullable(),
    description: z.string().nullable(),
    ai_edited: z.boolean(),
    first_published_at: isoInstant,
    professional: z
      .object({ id, slug: z.string(), display_name: z.string(), primary_category: CategoryRef })
      .strict(),
    images: z.array(PublicProjectImage),
    cover_image_id: id.nullable(),
    viewer: ProjectViewer.nullable(),
    /** First-open (0.33.0, D-FO-01): a labelled staging sample; the app and web show "Sample". */
    is_sample: z.boolean(),
  })
  .strict();
export type PortfolioProjectPublic = z.infer<typeof PortfolioProjectPublic>;

// ---------------------------------------------------------------------------------------------
// Home (H-10)

/**
 * `GET /home` (08 §2.5). `conversations` holds the homeowner's most recent conversations for
 * the H-11 slot (P9, D-P9-36); consultations and follow updates are cut (MVP-D-119), so those
 * lists are empty. `is_first_run` is true until the homeowner has a conversation (D-P8-40).
 */
export const HomeFeed = z
  .object({
    categories: z.array(CategoryRef.extend({ sort_order: z.number().int() }).strict()),
    near_you: z
      .object({
        locality: LocalityRef.nullable(),
        professionals: z.array(ProfessionalCard).max(10),
      })
      .strict(),
    conversations: z.array(ConversationSummary).max(10),
    upcoming_consultations: z.array(z.unknown()).max(0),
    updates: z.array(z.unknown()).max(0),
    is_first_run: z.boolean(),
  })
  .strict();
export type HomeFeed = z.infer<typeof HomeFeed>;

// ---------------------------------------------------------------------------------------------
// Sitemap (SEO-007)

/**
 * G-04 (0.144.0): `pages` (the editorial pages that exist with the current switches) and `guides`
 * (help pages) join the three database lists. Their `lastmod` is the date the page's words last
 * changed (`SITE_PAGES` in `site.ts`), never a build time.
 */
// G-07 (0.147.0): `collections` (live nodes and collections above the thin-page rule) and `designs`.
export const SitemapKind = z.enum([
  'listings',
  'professionals',
  'projects',
  'pages',
  'guides',
  'collections',
  'designs',
]);
export type SitemapKind = z.infer<typeof SitemapKind>;

export const SitemapEntries = z
  .object({
    entries: z
      .array(z.object({ path: z.string().startsWith('/'), lastmod: isoInstant }).strict())
      .max(50_000),
  })
  .strict();
export type SitemapEntries = z.infer<typeof SitemapEntries>;

// ---------------------------------------------------------------------------------------------
// Leads (08 §2.16)

export const LeadKind = z.enum([
  'pro_interest',
  'homeowner_interest',
  'category_waitlist',
  'contact',
]);
export type LeadKind = z.infer<typeof LeadKind>;

const Token = z.string().regex(/^[a-z0-9_-]{1,40}$/);

/** `utm` values that are not plain tokens are dropped to null (13 §2.2). */
const UtmValue = z
  .string()
  .max(200)
  .optional()
  .nullable()
  .transform((v) => (v && Token.safeParse(v).success ? v : null));

/**
 * `POST /leads` body. Honeypot `website_url` filled means 202 and nothing stored (the API checks
 * it before this schema's other rules matter). Per-kind rules (10 X-3): `contact` needs
 * `message`, `category_waitlist` needs `category_id`; every kind needs a phone or an email.
 */
export const CreateLead = z
  .object({
    kind: LeadKind,
    name: z.string().trim().min(1).max(80).optional(),
    phone: z.string().min(10).max(20).optional(),
    email: z.email().max(254).optional(),
    category_id: id.optional(),
    locality_id: id.optional(),
    message: z.string().trim().min(1).max(1000).optional(),
    source: Token.optional(),
    utm: z.object({ source: UtmValue, medium: UtmValue, campaign: UtmValue }).strict().optional(),
    consent_notice_id: id,
    website_url: z.string().max(500).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!b.phone && !b.email) {
      ctx.addIssue({ code: 'custom', message: 'contact_required', path: ['phone'] });
    }
    if (b.kind === 'contact' && !b.message) {
      ctx.addIssue({ code: 'custom', message: 'message_required', path: ['message'] });
    }
    if (b.kind === 'category_waitlist' && !b.category_id) {
      ctx.addIssue({ code: 'custom', message: 'category_required', path: ['category_id'] });
    }
  });
export type CreateLead = z.infer<typeof CreateLead>;

export const LeadCreated = z.object({ lead_id: id }).strict();
export type LeadCreated = z.infer<typeof LeadCreated>;

// ---------------------------------------------------------------------------------------------
// Taxonomy (D-P8-62)

/**
 * `GET /taxonomy/categories?listed=true`: only the categories listed publicly (active, with at
 * least `discovery.launch.min_public_per_category` public professionals, D-P8-07). The response
 * shape is unchanged, so installed apps that parse it strictly keep working.
 */
export const CategoriesQuery = z.object({ listed: z.enum(['true', 'false']).optional() }).strict();
export type CategoriesQuery = z.infer<typeof CategoriesQuery>;
