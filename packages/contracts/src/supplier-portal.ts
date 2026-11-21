import { CatalogueCard } from './catalogue-browse';
import { CatalogueReviewState } from './catalogue';
import { CatalogueSupplierStatus } from './catalogue-supply';
import { CatalogueIngestMapping } from './catalogue-ingest';
import { z } from './zod';

/**
 * EC-017 (0.113.0, TATVA-DOCS/36 Prompt 017; D-EC-06, D-EC-05, D-EC-10, D-EC-14): the first stage of
 * the supplier side of the marketplace.
 *
 * - Supplier members are people staff add by phone number to a staff-onboarded supplier
 *   organisation (D-EC-1702). They sign in on the web with the phone code (DS-008) and work at
 *   `/supplier`; there are no supplier screens in the phone app (D-EC-14). Every answer is limited
 *   to the member's own organisation.
 * - A supplier uploads a product sheet through the EC-005 pipeline, only to its own source with a
 *   written permission on file; every product waits for staff review (D-EC-1704).
 * - Profile changes the supplier proposes are public only after staff publish them (D-EC-1705).
 * - "Ask the supplier" is an enquiry with the member's consent to share their first name and the
 *   question (D-EC-1707). No reviews, ratings or prices anywhere (D-EC-10, D-EC-0601).
 */

const isoInstant = z.iso.datetime({ offset: false });
const isoDate = z.iso.date();
const citySlug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/);
const text = (max: number) => z.string().trim().min(1).max(max);

/** The consent words a member agrees to before an enquiry is sent; the version is stored with it. */
export const SUPPLIER_ENQUIRY_CONSENT_VERSION = 'ec017-1';
export const SUPPLIER_ENQUIRY_CONSENT_TEXT = (supplier: string) =>
  `Share my first name and this question with ${supplier}. My phone number is not shared.`;

export const SupplierMemberRole = z.enum(['owner', 'member']);
export type SupplierMemberRole = z.infer<typeof SupplierMemberRole>;
export const SupplierMemberStatus = z.enum(['invited', 'active', 'removed']);
export type SupplierMemberStatus = z.infer<typeof SupplierMemberStatus>;

// ---------------------------------------------------------------------------------------------
// The supplier area (`/supplier/*`, member realm, web session)
// ---------------------------------------------------------------------------------------------

export const SupplierOrganisation = z
  .object({
    id: z.uuid(),
    slug,
    name: z.string(),
    city: citySlug.nullable(),
    status: CatalogueSupplierStatus,
    verified_on: isoDate.nullable(),
  })
  .strict();
export type SupplierOrganisation = z.infer<typeof SupplierOrganisation>;

/** `GET /supplier/me`: who is signed in and for which organisation. */
export const SupplierMe = z
  .object({
    member_id: z.uuid(),
    role: SupplierMemberRole,
    organisation: SupplierOrganisation,
  })
  .strict();
export type SupplierMe = z.infer<typeof SupplierMe>;

/** EC-SU-01 and EC-SU-07: what needs attention, and counts only from stored records. */
export const SupplierHome = z
  .object({
    organisation: SupplierOrganisation,
    products: z
      .object({
        in_review: z.number().int().min(0),
        approved: z.number().int().min(0),
        rejected: z.number().int().min(0),
      })
      .strict(),
    imports_with_problems: z.number().int().min(0),
    imports_running: z.number().int().min(0),
    enquiries_waiting: z.number().int().min(0),
    enquiries_total: z.number().int().min(0),
    profile_waiting: z.boolean(),
    /** Whether a sheet can be uploaded now: an own source with a written permission in force. */
    can_upload: z.boolean(),
    /** Views, saves and uses in designs are not counted per product yet (D-EC-1709). */
    usage_counts: z.literal('not_counted_yet'),
  })
  .strict();
export type SupplierHome = z.infer<typeof SupplierHome>;

export const SupplierProfileFields = z
  .object({
    about: z.string().nullable(),
    service_areas: z.array(citySlug).max(20),
    delivery_notes: z.string().nullable(),
  })
  .strict();
export type SupplierProfileFields = z.infer<typeof SupplierProfileFields>;

/** EC-SU-02: the published profile, the change waiting for staff, and staff's note when sent back. */
export const SupplierProfile = z
  .object({
    organisation: SupplierOrganisation,
    published: SupplierProfileFields,
    published_at: isoInstant.nullable(),
    waiting: SupplierProfileFields.nullable(),
    waiting_since: isoInstant.nullable(),
    staff_note: z.string().nullable(),
    /** Set by staff from the written permission (D-EC-1706); not editable here. */
    public_url: z.string().nullable(),
  })
  .strict();
export type SupplierProfile = z.infer<typeof SupplierProfile>;

/** `PUT /supplier/profile`: propose a change; staff publish it (D-EC-1705). */
export const ProposeSupplierProfile = z
  .object({
    about: text(1000).nullable(),
    service_areas: z
      .array(citySlug)
      .max(20)
      .refine((a) => new Set(a).size === a.length, { message: 'List each city once.' }),
    delivery_notes: text(500).nullable(),
  })
  .strict();
export type ProposeSupplierProfile = z.infer<typeof ProposeSupplierProfile>;

/** EC-SU-05: one of the organisation's products with its review state. Never a price here yet. */
export const SupplierProduct = z
  .object({
    id: z.uuid(),
    name: z.string(),
    brand: z.string(),
    category: z.string(),
    review_state: CatalogueReviewState,
    /** Staff's reason when a product was sent back ("Needs changes"). */
    review_note: z.string().nullable(),
    sizes: z.number().int().min(0),
    images: z.number().int().min(0),
    updated_at: isoInstant,
  })
  .strict();
export type SupplierProduct = z.infer<typeof SupplierProduct>;

export const SupplierProductList = z.object({ data: z.array(SupplierProduct).max(500) }).strict();
export type SupplierProductList = z.infer<typeof SupplierProductList>;

/** A source of the organisation a sheet can be uploaded to. */
export const SupplierSource = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(['supplier_sheet', 'supplier_entry']),
    /** A written permission allowing display is in force today (D-EC-05). */
    permitted: z.boolean(),
  })
  .strict();
export type SupplierSource = z.infer<typeof SupplierSource>;

export const SupplierSourceList = z.object({ data: z.array(SupplierSource).max(50) }).strict();
export type SupplierSourceList = z.infer<typeof SupplierSourceList>;

const base64 = z
  .string()
  .min(4)
  .max(11_200_000)
  .regex(/^[A-Za-z0-9+/]+=*$/, { message: 'The file must be sent as base64.' });

/**
 * `POST /supplier/imports` (EC-SU-03): a sheet for the organisation's own source. The member
 * confirms the rights statement; a check (`dry_run`) is the default first step.
 */
export const StartSupplierImport = z
  .object({
    source_id: z.uuid(),
    file_name: z.string().trim().min(1).max(200),
    content_base64: base64,
    mapping: CatalogueIngestMapping.optional(),
    price_city: citySlug.optional(),
    price_observed_on: isoDate.optional(),
    dry_run: z.boolean().default(true),
    /** "We own these product details and photos, or have the maker's permission to share them." */
    rights_confirmed: z.literal(true),
  })
  .strict();
export type StartSupplierImport = z.infer<typeof StartSupplierImport>;

/** The rights statement the member confirms, kept with the import as its reason. */
export const SUPPLIER_RIGHTS_STATEMENT =
  'We own these product details and photos, or have the maker’s written permission to share them with Tatva for the uses in our agreement.';

// ---------------------------------------------------------------------------------------------
// Enquiries (EC-P-06, EC-SU-06)
// ---------------------------------------------------------------------------------------------

export const SupplierEnquiryStatus = z.enum(['open', 'answered', 'closed']);
export type SupplierEnquiryStatus = z.infer<typeof SupplierEnquiryStatus>;

export const SupplierEnquiryMessage = z
  .object({
    id: z.uuid(),
    from: z.enum(['member', 'supplier']),
    body: z.string(),
    created_at: isoInstant,
  })
  .strict();
export type SupplierEnquiryMessage = z.infer<typeof SupplierEnquiryMessage>;

export const SupplierEnquirySummary = z
  .object({
    id: z.uuid(),
    status: SupplierEnquiryStatus,
    product_id: z.uuid().nullable(),
    product_name: z.string(),
    /** The supplier sees the member's first name; the member sees the supplier's name. */
    other_party: z.string(),
    last_message_at: isoInstant,
    unread: z.boolean(),
    created_at: isoInstant,
  })
  .strict();
export type SupplierEnquirySummary = z.infer<typeof SupplierEnquirySummary>;

export const SupplierEnquiryList = z
  .object({ data: z.array(SupplierEnquirySummary).max(200) })
  .strict();
export type SupplierEnquiryList = z.infer<typeof SupplierEnquiryList>;

export const SupplierEnquiryThread = z
  .object({
    enquiry: SupplierEnquirySummary,
    messages: z.array(SupplierEnquiryMessage).max(500),
    can_reply: z.boolean(),
  })
  .strict();
export type SupplierEnquiryThread = z.infer<typeof SupplierEnquiryThread>;

export const ReplySupplierEnquiry = z
  .object({ body: text(2000), client_msg_id: z.uuid() })
  .strict();
export type ReplySupplierEnquiry = z.infer<typeof ReplySupplierEnquiry>;

/** `POST /catalogue/items/{id}/enquiries`: "Ask the supplier", with the member's consent. */
export const AskSupplier = z
  .object({
    body: text(2000),
    client_msg_id: z.uuid(),
    consent: z.literal(true),
    consent_version: z.literal(SUPPLIER_ENQUIRY_CONSENT_VERSION),
  })
  .strict();
export type AskSupplier = z.infer<typeof AskSupplier>;

/** EC-SU-08: the organisation's members as the supplier sees them (masked phone numbers). */
export const SupplierTeamMember = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    phone_last4: z.string().regex(/^[0-9]{4}$/),
    role: SupplierMemberRole,
    status: z.enum(['invited', 'active']),
    you: z.boolean(),
  })
  .strict();
export type SupplierTeamMember = z.infer<typeof SupplierTeamMember>;

export const SupplierTeam = z.object({ data: z.array(SupplierTeamMember).max(50) }).strict();
export type SupplierTeam = z.infer<typeof SupplierTeam>;

// ---------------------------------------------------------------------------------------------
// The public supplier page (EC-P-07)
// ---------------------------------------------------------------------------------------------

/** `GET /catalogue/suppliers/{slug}`: active suppliers only; no contact details, reviews or prices. */
export const CatalogueSupplierPage = z
  .object({
    slug,
    name: z.string(),
    city: citySlug.nullable(),
    verified_on: isoDate.nullable(),
    about: z.string().nullable(),
    service_areas: z.array(citySlug).max(20),
    delivery_notes: z.string().nullable(),
    /** Only when staff recorded the supplier's own page from the written permission. */
    public_url: z.string().nullable(),
    brands: z.array(z.string()).max(50),
    products: z.array(CatalogueCard).max(48),
    product_total: z.number().int().min(0),
    takes_enquiries: z.boolean(),
  })
  .strict();
export type CatalogueSupplierPage = z.infer<typeof CatalogueSupplierPage>;

// ---------------------------------------------------------------------------------------------
// Staff (console EC-A-06 members and profile)
// ---------------------------------------------------------------------------------------------

export const AdminSupplierMember = z
  .object({
    id: z.uuid(),
    supplier_id: z.uuid(),
    phone: z.string().nullable(),
    name: z.string().nullable(),
    role: SupplierMemberRole,
    status: SupplierMemberStatus,
    linked_at: isoInstant.nullable(),
    removed_at: isoInstant.nullable(),
    removed_reason: z.string().nullable(),
    created_at: isoInstant,
  })
  .strict();
export type AdminSupplierMember = z.infer<typeof AdminSupplierMember>;

export const AdminSupplierMemberList = z
  .object({ data: z.array(AdminSupplierMember).max(200) })
  .strict();
export type AdminSupplierMemberList = z.infer<typeof AdminSupplierMemberList>;

export const AddSupplierMember = z
  .object({
    phone: z.string().regex(/^\+91[6-9][0-9]{9}$/, 'Use the +91 form with ten digits.'),
    role: SupplierMemberRole.default('member'),
  })
  .strict();
export type AddSupplierMember = z.infer<typeof AddSupplierMember>;

export const RemoveSupplierMember = z.object({ reason: text(500) }).strict();
export type RemoveSupplierMember = z.infer<typeof RemoveSupplierMember>;

/** Staff's view of a supplier's profile with the waiting change (publish or send back). */
export const AdminSupplierProfile = SupplierProfile.extend({
  waiting_by: z.string().nullable(),
}).strict();
export type AdminSupplierProfile = z.infer<typeof AdminSupplierProfile>;

export const SendBackSupplierProfile = z.object({ note: text(500) }).strict();
export type SendBackSupplierProfile = z.infer<typeof SendBackSupplierProfile>;
