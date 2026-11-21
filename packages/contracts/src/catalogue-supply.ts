import {
  AdminCatalogueProduct,
  CatalogueAvailability,
  CatalogueAvailabilityStatus,
  CatalogueCategory,
  CataloguePriceType,
  SizeProvenance,
} from './catalogue';
import { CatalogueColour, CatalogueMaterial } from './catalogue-browse';
import { FrontAccess } from './design';
import { z } from './zod';

/**
 * EC-004 (0.106.0, TATVA-DOCS/36 Prompt 004): the catalogue's supply side, extending the BF-092
 * catalogue. Staff shapes only: no member answer changes in this version.
 *
 * - Brands are the existing makers (`catalogue_makers`).
 * - Suppliers are their own organisation, onboarded by staff (D-EC-06). Contact details are staff
 *   data and never reach a member.
 * - Sources say where a product record comes from. Every source except Tatva's own needs a
 *   written-permission record on file before a product from it can be approved (D-EC-05). Each
 *   permitted use is kept separately (Part 2 A).
 * - Products are reviewed (approve, reject with a note, correct with the version the editor saw)
 *   and merged; every change is a numbered history entry.
 */

const isoDate = z.iso.date();
const isoInstant = z.iso.datetime({ offset: false });
const slug = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/);
const citySlug = slug;
const sizeMm = z.number().int().min(10).max(20_000);
const name = z.string().trim().min(2).max(120);
const note = (max: number) => z.string().trim().min(1).max(max);

// ---------------------------------------------------------------------------------------------
// Brands (makers)

export const CatalogueMakerStatus = z.enum(['active', 'paused', 'ended']);
export type CatalogueMakerStatus = z.infer<typeof CatalogueMakerStatus>;

export const AdminCatalogueMaker = z
  .object({
    id: z.uuid(),
    slug,
    name: z.string(),
    status: CatalogueMakerStatus,
    demo: z.boolean(),
    product_count: z.number().int().min(0),
  })
  .strict();
export type AdminCatalogueMaker = z.infer<typeof AdminCatalogueMaker>;

export const AdminCatalogueMakerList = z
  .object({ data: z.array(AdminCatalogueMaker).max(500) })
  .strict();
export type AdminCatalogueMakerList = z.infer<typeof AdminCatalogueMakerList>;

export const CreateCatalogueMaker = z.object({ slug, name }).strict();
export type CreateCatalogueMaker = z.infer<typeof CreateCatalogueMaker>;

export const UpdateCatalogueMaker = z
  .object({ name: name.optional(), status: CatalogueMakerStatus.optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Change at least one field.' });
export type UpdateCatalogueMaker = z.infer<typeof UpdateCatalogueMaker>;

// ---------------------------------------------------------------------------------------------
// Suppliers (D-EC-06)

export const CatalogueSupplierStatus = z.enum(['onboarding', 'active', 'paused', 'ended']);
export type CatalogueSupplierStatus = z.infer<typeof CatalogueSupplierStatus>;

const phone = z.string().regex(/^\+[1-9][0-9]{7,14}$/, 'Use the +91 form, digits only.');
const email = z
  .string()
  .trim()
  .max(200)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/);

/** EC-017: an https address on a named host, never a social or pin site (as the database check). */
export const supplierPageUrl = z
  .string()
  .trim()
  .max(300)
  .regex(/^https:\/\/[^/\s@]+(\/\S*)?$/, { message: 'Use an https address.' })
  .refine((v) => !/(pinterest|instagram|houzz|facebook)\./i.test(v), {
    message: 'Use the supplier’s own site, not a social or pin site.',
  });

export const AdminCatalogueSupplier = z
  .object({
    id: z.uuid(),
    slug,
    name: z.string(),
    legal_name: z.string().nullable(),
    city: citySlug.nullable(),
    contact_name: z.string().nullable(),
    contact_phone: z.string().nullable(),
    contact_email: z.string().nullable(),
    status: CatalogueSupplierStatus,
    verified_at: isoInstant.nullable(),
    notes: z.string().nullable(),
    source_count: z.number().int().min(0),
    product_count: z.number().int().min(0),
    created_at: isoInstant,
    // EC-017 (0.113.0): members, a profile change waiting for staff, the supplier's own page.
    member_count: z.number().int().min(0),
    profile_waiting: z.boolean(),
    public_url: z.string().nullable(),
  })
  .strict();
export type AdminCatalogueSupplier = z.infer<typeof AdminCatalogueSupplier>;

export const AdminCatalogueSupplierList = z
  .object({ data: z.array(AdminCatalogueSupplier).max(500) })
  .strict();
export type AdminCatalogueSupplierList = z.infer<typeof AdminCatalogueSupplierList>;

export const CreateCatalogueSupplier = z
  .object({
    slug,
    name,
    legal_name: z.string().trim().min(2).max(200).optional(),
    city: citySlug.optional(),
    contact_name: note(120).optional(),
    contact_phone: phone.optional(),
    contact_email: email.optional(),
    notes: note(2000).optional(),
  })
  .strict();
export type CreateCatalogueSupplier = z.infer<typeof CreateCatalogueSupplier>;

/** Setting `status` to `active` is the staff verification: the server stamps who and when. */
export const UpdateCatalogueSupplier = z
  .object({
    name: name.optional(),
    legal_name: z.string().trim().min(2).max(200).nullable().optional(),
    city: citySlug.nullable().optional(),
    contact_name: note(120).nullable().optional(),
    contact_phone: phone.nullable().optional(),
    contact_email: email.nullable().optional(),
    notes: note(2000).nullable().optional(),
    status: CatalogueSupplierStatus.optional(),
    /**
     * EC-017 (D-EC-1706): the supplier's own web page, only from their written permission; the server
     * stamps who and when. https only, never a social or pin site.
     */
    public_url: supplierPageUrl.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Change at least one field.' });
export type UpdateCatalogueSupplier = z.infer<typeof UpdateCatalogueSupplier>;

// ---------------------------------------------------------------------------------------------
// Sources and written permissions (D-EC-05)

export const CatalogueSourceKind = z.enum([
  'tatva_own',
  'supplier_sheet',
  'supplier_entry',
  'maker_specification',
]);
export type CatalogueSourceKind = z.infer<typeof CatalogueSourceKind>;

export const CatalogueSourceStatus = z.enum(['active', 'paused', 'ended']);
export type CatalogueSourceStatus = z.infer<typeof CatalogueSourceStatus>;

/** Whether a permission counts today (revoked and expired never do). */
export const CataloguePermissionState = z.enum(['current', 'not_started', 'expired', 'revoked']);
export type CataloguePermissionState = z.infer<typeof CataloguePermissionState>;

export const CataloguePermission = z
  .object({
    id: z.uuid(),
    granted_by_name: z.string(),
    granted_by_role: z.string().nullable(),
    granted_on: isoDate,
    evidence_ref: z.string(),
    evidence_file_id: z.uuid().nullable(),
    allow_display: z.boolean(),
    allow_download: z.boolean(),
    allow_transform: z.boolean(),
    allow_commercial: z.boolean(),
    allow_ai_training: z.boolean(),
    /** EC-005: Tatva's server may fetch the supplier's feed and photos from `fetch_base_url`. */
    allow_server_fetch: z.boolean(),
    attribution_text: z.string().nullable(),
    expires_on: isoDate.nullable(),
    removal_terms: z.string().nullable(),
    created_at: isoInstant,
    revoked_at: isoInstant.nullable(),
    revoked_reason: z.string().nullable(),
    state: CataloguePermissionState,
  })
  .strict();
export type CataloguePermission = z.infer<typeof CataloguePermission>;

export const AdminCatalogueSource = z
  .object({
    id: z.uuid(),
    kind: CatalogueSourceKind,
    name: z.string(),
    supplier_id: z.uuid().nullable(),
    supplier_name: z.string().nullable(),
    maker_id: z.uuid().nullable(),
    maker_name: z.string().nullable(),
    status: CatalogueSourceStatus,
    notes: z.string().nullable(),
    /** EC-005: the only web address the server may fetch from for this source, or null. */
    fetch_base_url: z.string().nullable(),
    /** EC-005: server fetches allowed per hour for this source. */
    fetch_per_hour: z.number().int().min(1).max(3600),
    /** Tatva's own source needs none; every other kind needs a current permission with display. */
    permission_on_file: z.boolean(),
    permissions: z.array(CataloguePermission).max(50),
    product_count: z.number().int().min(0),
    created_at: isoInstant,
  })
  .strict();
export type AdminCatalogueSource = z.infer<typeof AdminCatalogueSource>;

export const AdminCatalogueSourceList = z
  .object({ data: z.array(AdminCatalogueSource).max(500) })
  .strict();
export type AdminCatalogueSourceList = z.infer<typeof AdminCatalogueSourceList>;

export const CreateCatalogueSource = z
  .object({
    kind: CatalogueSourceKind,
    name,
    supplier_id: z.uuid().optional(),
    maker_id: z.uuid().optional(),
    notes: note(2000).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const supplierKind = v.kind === 'supplier_sheet' || v.kind === 'supplier_entry';
    if (supplierKind && !v.supplier_id)
      ctx.addIssue({ code: 'custom', path: ['supplier_id'], message: 'Choose the supplier.' });
    if (v.kind === 'maker_specification' && !v.maker_id)
      ctx.addIssue({ code: 'custom', path: ['maker_id'], message: 'Choose the brand.' });
    if (v.kind === 'tatva_own' && (v.supplier_id || v.maker_id))
      ctx.addIssue({ code: 'custom', path: ['kind'], message: "Tatva's own has no owner." });
  });
export type CreateCatalogueSource = z.infer<typeof CreateCatalogueSource>;

/**
 * EC-005: the fetch address of a source. https only, a host and a path ending in "/", no user,
 * query or fragment, never a social or pin site (the database checks the same).
 */
export const CatalogueFetchBaseUrl = z
  .string()
  .trim()
  .max(300)
  .regex(/^https:\/\/[a-z0-9.-]+(:[0-9]{2,5})?\/([A-Za-z0-9._~%/-]*\/)?$/, {
    message: 'Use an https address that ends in "/", for example https://feeds.example.in/tatva/.',
  })
  .refine((v) => !/(pinterest|instagram|houzz)/i.test(v), {
    message: 'Social and pin sites are never a catalogue source.',
  })
  .refine((v) => isPublicFetchUrl(v), {
    message: "Use the supplier's public web address (a named host, not a number or a local name).",
  });

/** A named public host: not an IP number, not localhost, and not a local or internal name. */
export function isPublicFetchUrl(url: string): boolean {
  const host = /^https:\/\/([a-z0-9.-]+)/.exec(url)?.[1] ?? '';
  if (!host.includes('.') || /^[0-9.]+$/.test(host)) return false;
  return !/(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(host);
}

export const UpdateCatalogueSource = z
  .object({
    name: name.optional(),
    status: CatalogueSourceStatus.optional(),
    notes: note(2000).nullable().optional(),
    fetch_base_url: CatalogueFetchBaseUrl.nullable().optional(),
    fetch_per_hour: z.number().int().min(1).max(3600).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Change at least one field.' });
export type UpdateCatalogueSource = z.infer<typeof UpdateCatalogueSource>;

/**
 * The written-permission record (D-EC-05). `evidence_ref` says where the signed letter or email
 * is kept; staff never type a password or a document's contents here.
 */
export const RecordCataloguePermission = z
  .object({
    granted_by_name: name,
    granted_by_role: note(120).optional(),
    granted_on: isoDate,
    evidence_ref: z.string().trim().min(4).max(300),
    evidence_file_id: z.uuid().optional(),
    allow_display: z.boolean(),
    allow_download: z.boolean(),
    allow_transform: z.boolean(),
    allow_commercial: z.boolean(),
    allow_ai_training: z.boolean(),
    /** EC-005: off unless the letter says Tatva's server may fetch from the supplier's address. */
    allow_server_fetch: z.boolean().default(false),
    attribution_text: note(300).optional(),
    expires_on: isoDate.optional(),
    removal_terms: note(1000).optional(),
  })
  .strict()
  .refine((v) => !v.expires_on || v.expires_on > v.granted_on, {
    path: ['expires_on'],
    message: 'The end date must be after the date it was given.',
  });
export type RecordCataloguePermission = z.infer<typeof RecordCataloguePermission>;

// ---------------------------------------------------------------------------------------------
// Products: create, correct, review, merge, prices, availability, images, 3D slots

export const CatalogueVariantInput = z
  .object({
    code: z.string().trim().min(1).max(60),
    label: z.string().trim().min(1).max(120),
    width_mm: sizeMm,
    depth_mm: sizeMm,
    height_mm: sizeMm,
    front_access: FrontAccess,
    size_provenance: SizeProvenance,
    size_evidence_ref: z.string().trim().min(1).max(300).optional(),
    maker_sku: z.string().trim().min(1).max(60).optional(),
    gtin: z
      .string()
      .regex(/^([0-9]{8}|[0-9]{12,14})$/)
      .optional(),
  })
  .strict()
  .refine((v) => v.size_provenance === 'demo_template' || !!v.size_evidence_ref, {
    path: ['size_evidence_ref'],
    message: "A maker's size needs the evidence reference.",
  });
export type CatalogueVariantInput = z.infer<typeof CatalogueVariantInput>;

/** Staff entry of a product from a permitted source; it lands in review. */
export const CreateCatalogueProduct = z
  .object({
    maker_id: z.uuid(),
    supplier_id: z.uuid().optional(),
    source_id: z.uuid(),
    slug,
    name: z.string().trim().min(2).max(120),
    category: CatalogueCategory,
    styles: z.array(slug).max(20).optional(),
    /** EC-006 (0.108.0, D-EC-0603): search tags from the fixed lists. */
    materials: z.array(CatalogueMaterial).max(12).optional(),
    colours: z.array(CatalogueColour).max(12).optional(),
    description: note(2000).optional(),
    variants: z.array(CatalogueVariantInput).min(1).max(40),
  })
  .strict();
export type CreateCatalogueProduct = z.infer<typeof CreateCatalogueProduct>;

/**
 * A correction (EC-A-02 "correct"). `expected_version` is the version the editor saw; a newer one
 * answers 409 `CATALOGUE_VERSION_STALE`. A correction to an approved product sends it back to
 * review only when its source changes.
 */
export const CorrectCatalogueProduct = z
  .object({
    expected_version: z.number().int().min(1),
    name: z.string().trim().min(2).max(120).optional(),
    category: CatalogueCategory.optional(),
    styles: z.array(slug).max(20).optional(),
    materials: z.array(CatalogueMaterial).max(12).optional(),
    colours: z.array(CatalogueColour).max(12).optional(),
    description: note(2000).nullable().optional(),
    source_id: z.uuid().optional(),
    supplier_id: z.uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 1, { message: 'Change at least one field.' });
export type CorrectCatalogueProduct = z.infer<typeof CorrectCatalogueProduct>;

export const RejectCatalogueProduct = z
  .object({ note: z.string().trim().min(3).max(500) })
  .strict();
export type RejectCatalogueProduct = z.infer<typeof RejectCatalogueProduct>;

export const MergeCatalogueProduct = z.object({ into_id: z.uuid() }).strict();
export type MergeCatalogueProduct = z.infer<typeof MergeCatalogueProduct>;

/** A price as seen, entered by staff: always amount, city, date and source (Part 2 A). */
export const AddCataloguePrice = z
  .object({
    amount_paise: z.number().int().min(1).max(10_000_000_000),
    city: citySlug,
    observed_on: isoDate,
    source: z.string().trim().min(1).max(120),
    source_ref: z.string().trim().min(1).max(300).optional(),
    price_type: CataloguePriceType,
    source_id: z.uuid().optional(),
  })
  .strict();
export type AddCataloguePrice = z.infer<typeof AddCataloguePrice>;

export const SetCatalogueAvailability = z
  .object({
    status: CatalogueAvailabilityStatus,
    as_of: isoDate,
    source: z.string().trim().min(1).max(120),
  })
  .strict();
export type SetCatalogueAvailability = z.infer<typeof SetCatalogueAvailability>;

export const AttachCatalogueImage = z
  .object({
    file_id: z.uuid(),
    alt_text: z.string().trim().min(3).max(200),
    position: z.number().int().min(0).max(19).optional(),
  })
  .strict();
export type AttachCatalogueImage = z.infer<typeof AttachCatalogueImage>;

export const CatalogueAssetKind = z.enum(['model_glb', 'model_usdz', 'plan_symbol']);
export type CatalogueAssetKind = z.infer<typeof CatalogueAssetKind>;

export const CatalogueEventKind = z.enum([
  'created',
  'imported',
  'corrected',
  'approved',
  'rejected',
  'retired',
  'restored',
  'merged_away',
  'merged_in',
  'price_added',
  'availability_set',
  'image_added',
  'image_removed',
]);
export type CatalogueEventKind = z.infer<typeof CatalogueEventKind>;

export const CatalogueProductEvent = z
  .object({
    id: z.number().int(),
    version: z.number().int().min(1),
    kind: CatalogueEventKind,
    staff_name: z.string().nullable(),
    reason: z.string().nullable(),
    changes: z.record(z.string(), z.unknown()),
    created_at: isoInstant,
  })
  .strict();
export type CatalogueProductEvent = z.infer<typeof CatalogueProductEvent>;

export const CatalogueProductImage = z
  .object({
    id: z.uuid(),
    file_id: z.uuid(),
    permission_id: z.uuid(),
    alt_text: z.string(),
    position: z.number().int().min(0).max(19),
  })
  .strict();
export type CatalogueProductImage = z.infer<typeof CatalogueProductImage>;

/** Every variant has the three slots; `file_id` is null for "No 3D model yet". */
export const CatalogueAssetSlot = z
  .object({
    variant_id: z.uuid(),
    kind: CatalogueAssetKind,
    file_id: z.uuid().nullable(),
  })
  .strict();
export type CatalogueAssetSlot = z.infer<typeof CatalogueAssetSlot>;

export const CatalogueDuplicateReason = z.enum(['same_gtin', 'same_sku', 'similar_name']);
export const CatalogueDuplicate = z
  .object({
    id: z.uuid(),
    name: z.string(),
    maker: z.string(),
    reason: CatalogueDuplicateReason,
  })
  .strict();
export type CatalogueDuplicate = z.infer<typeof CatalogueDuplicate>;

/** EC-005: how an imported field was read. */
export const CatalogueFieldHow = z.enum([
  'as_written',
  'parsed',
  'guessed',
  'default',
  'generated',
]);
export type CatalogueFieldHow = z.infer<typeof CatalogueFieldHow>;

/** EC-005: the provenance of one field of a product (or of one of its sizes). */
export const CatalogueFieldSource = z
  .object({
    field: z.string().min(2).max(40),
    variant_id: z.uuid().nullable(),
    source_id: z.uuid(),
    source_name: z.string(),
    job_id: z.uuid().nullable(),
    row: z.number().int().min(1).nullable(),
    column: z.string().nullable(),
    raw_value: z.string().nullable(),
    how: CatalogueFieldHow,
    recorded_at: isoInstant,
  })
  .strict();
export type CatalogueFieldSource = z.infer<typeof CatalogueFieldSource>;

/** EC-A-03: the product with the source of every field, history, duplicates and slots. */
export const AdminCatalogueProductDetail = z
  .object({
    ...AdminCatalogueProduct.shape,
    description: z.string().nullable(),
    /** EC-006 (0.108.0): the search tags. */
    materials: z.array(CatalogueMaterial).max(12),
    colours: z.array(CatalogueColour).max(12),
    review_note: z.string().nullable(),
    reviewed_at: isoInstant.nullable(),
    merged_into_id: z.uuid().nullable(),
    supplier_id: z.uuid().nullable(),
    availability: z.array(CatalogueAvailability).max(400),
    images: z.array(CatalogueProductImage).max(20),
    asset_slots: z.array(CatalogueAssetSlot).max(120),
    events: z.array(CatalogueProductEvent).max(200),
    duplicates: z.array(CatalogueDuplicate).max(20),
    /** EC-005: where each field came from (empty for products entered by hand before 005). */
    field_sources: z.array(CatalogueFieldSource).max(400),
  })
  .strict();
export type AdminCatalogueProductDetail = z.infer<typeof AdminCatalogueProductDetail>;
