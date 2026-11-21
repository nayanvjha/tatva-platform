import { FrontAccess, FurnitureCategory, LibraryMaterial } from './design';
import { z } from './zod';

/**
 * DS-032 and DS-033 run by BF-092 (0.97.0): the product catalogue. SD-06 is DECIDED as option C
 * (partner CSV under an agreement plus staff entry from a maker's published specification; demo
 * templates for the rest) and SD-07 as option A (CC0 and Tatva-made textures; partner, Tatva-made
 * or CC0 models), both delegated on 16 Nov 2026.
 *
 * Two kinds of shape live here:
 * - member shapes (`CatalogueProduct`, `CatalogueProductDetail`, `CatalogueFinish`): what the
 *   Plan Studio reads. BF-092 (D-BF-0920, REVIEW): no price, rate, currency or rupee figure is in
 *   any member shape until SD-12 (rate data) is DECIDED. Prices are stored and staff can read
 *   them; a contract test and an API test keep them out of member answers.
 * - staff shapes (`AdminCatalogueProduct`, the import request and result): the console's.
 *
 * Every size is a whole millimetre between 10 and 20,000 (the `SceneObject` bounds). Every size
 * carries where it came from (`SizeProvenance`): `manufacturer_confirmed` only with a size
 * evidence reference; `demo_template` otherwise. Nothing here is set by a model.
 */

const isoDate = z.iso.date();
const isoInstant = z.iso.datetime({ offset: false });
const sizeMm = z.number().int().min(10).max(20_000);
const slug = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/);

/**
 * DS-032 task 2 (D-DS-303, REVIEW): the catalogue's categories, a superset of the room designer's
 * `FurnitureCategory` (never a rename) plus the BF-090 generic categories and the ones SD-06
 * section 2 proposed. Kept equal to `PlanFurnitureCategory`'s regex so a product's category is a
 * valid plan category.
 */
export const CatalogueCategory = z.enum([
  ...FurnitureCategory.options,
  // BF-090 generic categories.
  'cot',
  'bookshelf',
  'console_table',
  'dining_set',
  'cabinet',
  'kitchen_base',
  'appliance',
  'pooja_unit',
  'shoe_rack',
  // SD-06 section 2 proposals.
  'dining_table',
  'dining_chair',
  'kitchen_wall',
  'vanity',
]);
export type CatalogueCategory = z.infer<typeof CatalogueCategory>;

/**
 * Where a variant's size came from (`LibraryVerification` without `professional_verified`).
 * EC-005 (0.107.0) adds `supplier_stated`: the size a supplier's sheet states, with the sheet,
 * import and row as its evidence. It is never "Verified" (D-EC-0402); only a maker's confirmed
 * size is.
 */
export const SizeProvenance = z.enum([
  'demo_template',
  'manufacturer_confirmed',
  'supplier_stated',
]);
export type SizeProvenance = z.infer<typeof SizeProvenance>;

/** Where a finish's look came from (the finish table keeps the two original values). */
export const FinishProvenance = z.enum(['demo_template', 'manufacturer_confirmed']);
export type FinishProvenance = z.infer<typeof FinishProvenance>;

export const CatalogueStatus = z.enum(['active', 'retired']);
export type CatalogueStatus = z.infer<typeof CatalogueStatus>;

/** A finish a variant comes in (member shape: no licence, no price). */
export const CatalogueVariantFinish = z
  .object({
    slug: z.string().min(1).max(60),
    label: z.string(),
    swatch_hex: z.string().regex(/^#[0-9A-F]{6}$/),
    is_default: z.boolean(),
  })
  .strict();
export type CatalogueVariantFinish = z.infer<typeof CatalogueVariantFinish>;

/** One size of a product (member shape). */
export const CatalogueVariant = z
  .object({
    id: z.uuid(),
    code: z.string().min(1).max(60),
    label: z.string(),
    width_mm: sizeMm,
    depth_mm: sizeMm,
    height_mm: sizeMm,
    front_access: FrontAccess,
    size_provenance: SizeProvenance,
    /** The room designer's demo id for demo rows (`bed-queen-panel`), else null. */
    legacy_library_id: z.string().max(60).nullable(),
    finishes: z.array(CatalogueVariantFinish).max(40),
  })
  .strict();
export type CatalogueVariant = z.infer<typeof CatalogueVariant>;

/** A product in a list (member shape). No price field: D-BF-0920. */
export const CatalogueProduct = z
  .object({
    id: z.uuid(),
    maker: z.string(),
    maker_slug: slug,
    name: z.string(),
    slug,
    category: CatalogueCategory,
    styles: z.array(z.string()).max(20),
    /** True when every active variant is a demo template ("Demo size, edit to match"). */
    demo: z.boolean(),
    variants: z.array(CatalogueVariant).min(1).max(40),
  })
  .strict();
export type CatalogueProduct = z.infer<typeof CatalogueProduct>;

/** Availability by city (member shape: no price). */
export const CatalogueAvailabilityStatus = z.enum(['available', 'made_to_order', 'not_available']);
export const CatalogueAvailability = z
  .object({
    variant_id: z.uuid(),
    city: slug,
    status: CatalogueAvailabilityStatus,
    as_of: isoDate,
    source: z.string().min(1).max(120),
  })
  .strict();
export type CatalogueAvailability = z.infer<typeof CatalogueAvailability>;

export const CatalogueProductDetail = z
  .object({
    ...CatalogueProduct.shape,
    availability: z.array(CatalogueAvailability).max(400),
  })
  .strict();
export type CatalogueProductDetail = z.infer<typeof CatalogueProductDetail>;

export const CATALOGUE_PAGE_SIZE = 24;

export const CatalogueProductList = z
  .object({
    data: z.array(CatalogueProduct).max(CATALOGUE_PAGE_SIZE),
    page: z.number().int().min(1),
    total: z.number().int().min(0),
  })
  .strict();
export type CatalogueProductList = z.infer<typeof CatalogueProductList>;

const intParam = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const boolParam = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

/**
 * The list query (DS-032 section 8, DS-034 section 8). No price band before SD-12 (D-BF-0920):
 * a `price_band` parameter is refused as an unknown key.
 */
export const CatalogueProductsQuery = z
  .object({
    q: z.string().trim().min(2).max(60).optional(),
    category: CatalogueCategory.optional(),
    min_width_mm: intParam(10, 20_000).optional(),
    max_width_mm: intParam(10, 20_000).optional(),
    min_depth_mm: intParam(10, 20_000).optional(),
    max_depth_mm: intParam(10, 20_000).optional(),
    style: slug.optional(),
    city: slug.optional(),
    /** BF-092: only variants with a maker-confirmed size ("Real products" in the picker). */
    verified: boolParam,
    sort: z.enum(['name', 'newest', 'width']).optional(),
    page: intParam(1, 1_000).optional(),
  })
  .strict();
export type CatalogueProductsQuery = z.infer<typeof CatalogueProductsQuery>;

// ---------------------------------------------------------------------------------------------
// Prices (staff only before SD-12)

/** DS-032 task 3 (D-DS-304, REVIEW): no `quote` type; quotes are DS-058's own records. */
export const CataloguePriceType = z.enum(['mrp', 'list', 'retailer_advertised']);
export type CataloguePriceType = z.infer<typeof CataloguePriceType>;

/** A price as seen: integer paise, always with city, date, source and type. Staff only. */
export const CataloguePrice = z
  .object({
    variant_id: z.uuid(),
    amount_paise: z.number().int().min(1).max(10_000_000_000),
    currency: z.literal('INR'),
    city: slug,
    observed_on: isoDate,
    source: z.string().min(1).max(120),
    source_ref: z.string().max(300).nullable(),
    price_type: CataloguePriceType,
  })
  .strict();
export type CataloguePrice = z.infer<typeof CataloguePrice>;

export const AdminCatalogueVariant = z
  .object({
    ...CatalogueVariant.shape,
    status: CatalogueStatus,
    size_evidence_ref: z.string().max(300).nullable(),
  })
  .strict();
export type AdminCatalogueVariant = z.infer<typeof AdminCatalogueVariant>;

// ---------------------------------------------------------------------------------------------
// EC-004 (0.106.0): review and the data state label (spec section 10.3, Part 2 A)

/** Members see only `approved` products (spec 12.3 rule 3). New rows start `in_review`. */
export const CatalogueReviewState = z.enum(['in_review', 'approved', 'rejected']);
export type CatalogueReviewState = z.infer<typeof CatalogueReviewState>;

/** Part 2 A's explicit states, shown by `DataStateLabel`. Never guessed from missing data. */
export const CatalogueDataState = z.enum([
  'verified',
  'indicative',
  'unverified',
  'unavailable',
  'discontinued',
]);
export type CatalogueDataState = z.infer<typeof CatalogueDataState>;

export const CATALOGUE_DATA_STATE_LABEL: Readonly<Record<CatalogueDataState, string>> = {
  verified: 'Verified',
  indicative: 'Indicative',
  unverified: 'Unverified',
  unavailable: 'Unavailable',
  discontinued: 'Discontinued',
};

/**
 * EC-004 (D-EC-0402): one product's data state. Retired is Discontinued; not approved is
 * Unverified; every city saying "not available" is Unavailable; every active size confirmed by the
 * maker is Verified; anything else (a demo or unconfirmed size) is Indicative.
 */
export function catalogueDataState(p: {
  status: 'active' | 'retired';
  review_state: CatalogueReviewState;
  variants: readonly { status?: 'active' | 'retired'; size_provenance: SizeProvenance }[];
  availability?: readonly { status: 'available' | 'made_to_order' | 'not_available' }[];
}): CatalogueDataState {
  if (p.status === 'retired') return 'discontinued';
  if (p.review_state !== 'approved') return 'unverified';
  const avail = p.availability ?? [];
  if (avail.length > 0 && avail.every((a) => a.status === 'not_available')) return 'unavailable';
  const active = p.variants.filter((v) => (v.status ?? 'active') === 'active');
  if (active.length > 0 && active.every((v) => v.size_provenance === 'manufacturer_confirmed'))
    return 'verified';
  return 'indicative';
}

/** A product as the console reads it, with prices (staff only). */
export const AdminCatalogueProduct = z
  .object({
    id: z.uuid(),
    maker: z.string(),
    maker_slug: slug,
    maker_status: z.enum(['active', 'paused', 'ended']),
    name: z.string(),
    slug,
    category: CatalogueCategory,
    styles: z.array(z.string()).max(20),
    status: CatalogueStatus,
    variants: z.array(AdminCatalogueVariant).max(40),
    prices: z.array(CataloguePrice).max(400),
    last_price_on: isoDate.nullable(),
    updated_at: isoInstant,
    // EC-004 (0.106.0)
    review_state: CatalogueReviewState,
    data_state: CatalogueDataState,
    version: z.number().int().min(1),
    supplier: z.string().nullable(),
    source: z
      .object({ id: z.uuid(), name: z.string(), kind: z.string(), permission_on_file: z.boolean() })
      .strict()
      .nullable(),
    image_count: z.number().int().min(0),
  })
  .strict();
export type AdminCatalogueProduct = z.infer<typeof AdminCatalogueProduct>;

export const AdminCatalogueProductList = z
  .object({
    data: z.array(AdminCatalogueProduct).max(100),
    page: z.number().int().min(1),
    total: z.number().int().min(0),
  })
  .strict();
export type AdminCatalogueProductList = z.infer<typeof AdminCatalogueProductList>;

/** EC-004: what the review queue can ask to see missing (EC-A-02 "missing field"). */
export const CatalogueMissing = z.enum(['source', 'permission', 'price', 'image', 'size_evidence']);
export type CatalogueMissing = z.infer<typeof CatalogueMissing>;

export const AdminCatalogueQuery = z
  .object({
    status: CatalogueStatus.optional(),
    category: CatalogueCategory.optional(),
    page: intParam(1, 1_000).optional(),
    // EC-004 (0.106.0): search and review filters.
    q: z.string().trim().min(2).max(60).optional(),
    review: CatalogueReviewState.optional(),
    supplier_id: z.uuid().optional(),
    maker_id: z.uuid().optional(),
    missing: CatalogueMissing.optional(),
  })
  .strict();
export type AdminCatalogueQuery = z.infer<typeof AdminCatalogueQuery>;

// ---------------------------------------------------------------------------------------------
// Staff import (DS-032 tasks 8 to 10; layout from SD-06-07-import-format-proposal.md)

export const CatalogueImportKind = z.enum(['products', 'prices']);
export type CatalogueImportKind = z.infer<typeof CatalogueImportKind>;

/** The CSV header each file kind must have, in this order. */
export const CATALOGUE_IMPORT_COLUMNS = {
  products: [
    'maker_slug',
    'maker_name',
    'product_slug',
    'product_name',
    'category',
    'styles',
    'variant_code',
    'variant_label',
    'width_mm',
    'depth_mm',
    'height_mm',
    'front_access',
    'size_provenance',
    'size_evidence_ref',
    'finish_slugs',
    'default_finish_slug',
  ],
  prices: [
    'maker_slug',
    'product_slug',
    'variant_code',
    'amount_paise',
    'city',
    'observed_on',
    'source',
    'source_ref',
    'price_type',
  ],
} as const;

export const CatalogueImportRequest = z
  .object({
    kind: CatalogueImportKind,
    /** The file's text (read in the browser). Its byte size is checked against the setting. */
    csv: z.string().min(1),
    dry_run: z.boolean(),
  })
  .strict();
export type CatalogueImportRequest = z.infer<typeof CatalogueImportRequest>;

/** DS-032 section 12: the stable row error codes. */
export const CatalogueImportErrorCode = z.enum([
  'REQUIRED',
  'TYPE',
  'RANGE',
  'UNKNOWN_CATEGORY',
  'UNKNOWN_CITY',
  'UNKNOWN_PRODUCT',
  'UNKNOWN_FINISH',
  'SIZE_EVIDENCE_MISSING',
  'PRICE_SOURCE_MISSING',
  'FUTURE_DATE',
  'DUPLICATE_IN_FILE',
  'FORMULA',
  'HEADER',
]);
export type CatalogueImportErrorCode = z.infer<typeof CatalogueImportErrorCode>;

export const CatalogueImportRowError = z
  .object({
    /** 1-based line number in the file; the header is row 1. */
    row: z.number().int().min(1),
    column: z.string().max(60),
    code: CatalogueImportErrorCode,
    message: z.string().max(200),
    /** The cell, trimmed to 60 characters. */
    value: z.string().max(60),
  })
  .strict();
export type CatalogueImportRowError = z.infer<typeof CatalogueImportRowError>;

/** Most row errors one result carries (the rest are counted). */
export const CATALOGUE_IMPORT_ERRORS_MAX = 500;

export const CatalogueImportResult = z
  .object({
    run_id: z.uuid(),
    kind: CatalogueImportKind,
    dry_run: z.boolean(),
    content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    rows_total: z.number().int().min(0),
    rows_ok: z.number().int().min(0),
    rows_failed: z.number().int().min(0),
    /** False on a dry run and on any file with an error (all or nothing, D-DS-305). */
    written: z.boolean(),
    errors: z.array(CatalogueImportRowError).max(CATALOGUE_IMPORT_ERRORS_MAX),
  })
  .strict();
export type CatalogueImportResult = z.infer<typeof CatalogueImportResult>;

export const CatalogueImportRun = z
  .object({
    id: z.uuid(),
    kind: CatalogueImportKind,
    dry_run: z.boolean(),
    content_sha256: z.string(),
    rows_total: z.number().int().min(0),
    rows_ok: z.number().int().min(0),
    rows_failed: z.number().int().min(0),
    created_at: isoInstant,
  })
  .strict();
export type CatalogueImportRun = z.infer<typeof CatalogueImportRun>;

export const CatalogueImportRunList = z
  .object({ data: z.array(CatalogueImportRun).max(100) })
  .strict();
export type CatalogueImportRunList = z.infer<typeof CatalogueImportRunList>;

/**
 * `limits.catalogue_import` (seed 044, PROPOSED values). `cities` is the short list a price or
 * availability row's city slug is checked against, together with the `localities` cities (only
 * `gurugram` today), because no cities table exists (DS-032 section 3).
 */
export const CatalogueImportLimitsSetting = z
  .object({
    max_rows: z.number().int().min(1).max(50_000),
    max_bytes: z.number().int().min(1_024).max(16_777_216),
    cities: z.array(slug).max(200),
  })
  .strict();
export type CatalogueImportLimitsSetting = z.infer<typeof CatalogueImportLimitsSetting>;

// ---------------------------------------------------------------------------------------------
// Finishes (DS-033)

export const FinishSurface = z.enum(['floor', 'wall', 'ceiling', 'furniture']);
export type FinishSurface = z.infer<typeof FinishSurface>;

export const FinishSheen = z.enum(['matt', 'satin', 'gloss']);
export const FinishMapKind = z.enum([
  'base_colour',
  'normal',
  'roughness',
  'ambient_occlusion',
  'displacement',
]);
export type FinishMapKind = z.infer<typeof FinishMapKind>;
export const FinishColourSpace = z.enum(['srgb', 'linear']);

/** The colour space a map must use: sRGB for base colour, linear for the rest. */
export function colourSpaceFor(map: FinishMapKind): z.infer<typeof FinishColourSpace> {
  return map === 'base_colour' ? 'srgb' : 'linear';
}

const unit = z.number().min(0).max(1);
const tileMm = z.number().int().min(10).max(5_000);

/** Finish properties shared by the member and staff shapes. */
const finishFields = {
  slug: z.string().min(1).max(60),
  label: z.string().min(1).max(80),
  family: LibraryMaterial.shape.family,
  tone: LibraryMaterial.shape.tone,
  swatch_hex: z.string().regex(/^#[0-9A-F]{6}$/),
  surfaces: z.array(FinishSurface).min(1).max(4),
  tile_width_mm: tileMm.nullable(),
  tile_height_mm: tileMm.nullable(),
  roughness: unit.nullable(),
  metalness: unit.nullable(),
  sheen: FinishSheen.nullable(),
  finish_note: z.string().max(80).nullable(),
};

const tilePair = (f: { tile_width_mm: number | null; tile_height_mm: number | null }) =>
  (f.tile_width_mm === null) === (f.tile_height_mm === null);

/**
 * A finish as members read it (DS-033 task 11). The licence is staff-only (BF-092, D-BF-0923):
 * a member sees whether a licensed texture exists ("Texture" or "Colour only") and the attribution
 * text when the licence requires it, never the licence record.
 */
export const CatalogueFinish = z
  .object({
    ...finishFields,
    verification: FinishProvenance,
    textured: z.boolean(),
    attribution: z.string().max(300).nullable(),
  })
  .strict()
  .refine(tilePair, { message: 'tile width and height are both set or both empty' });
export type CatalogueFinish = z.infer<typeof CatalogueFinish>;

export const CatalogueFinishList = z.object({ data: z.array(CatalogueFinish).max(200) }).strict();
export type CatalogueFinishList = z.infer<typeof CatalogueFinishList>;

export const CatalogueFinishesQuery = z.object({ surface: FinishSurface.optional() }).strict();
export type CatalogueFinishesQuery = z.infer<typeof CatalogueFinishesQuery>;

/** A map attached to a finish (staff shape, with its licence). */
export const AdminFinishMap = z
  .object({
    map: FinishMapKind,
    file_id: z.uuid(),
    licence_id: z.uuid(),
    licence_type: z.string(),
    width_px: z.number().int().min(1),
    height_px: z.number().int().min(1),
    colour_space: FinishColourSpace,
    /** False when the licence has ended or been taken down (hidden from members at once). */
    live: z.boolean(),
  })
  .strict();
export type AdminFinishMap = z.infer<typeof AdminFinishMap>;

export const AdminCatalogueFinish = z
  .object({
    id: z.uuid(),
    ...finishFields,
    verification: FinishProvenance,
    maps: z.array(AdminFinishMap).max(5),
  })
  .strict();
export type AdminCatalogueFinish = z.infer<typeof AdminCatalogueFinish>;

export const AdminCatalogueFinishList = z
  .object({ data: z.array(AdminCatalogueFinish).max(200) })
  .strict();
export type AdminCatalogueFinishList = z.infer<typeof AdminCatalogueFinishList>;

export const CreateCatalogueFinish = z
  .object({
    slug: slug,
    label: finishFields.label,
    family: finishFields.family,
    tone: finishFields.tone,
    swatch_hex: finishFields.swatch_hex,
    surfaces: finishFields.surfaces,
    tile_width_mm: finishFields.tile_width_mm.optional(),
    tile_height_mm: finishFields.tile_height_mm.optional(),
    roughness: finishFields.roughness.optional(),
    metalness: finishFields.metalness.optional(),
    sheen: finishFields.sheen.optional(),
    finish_note: finishFields.finish_note.optional(),
  })
  .strict()
  .refine((f) => (f.tile_width_mm ?? null) === null || (f.tile_height_mm ?? null) !== null, {
    message: 'tile width and height are both set or both empty',
  })
  .refine((f) => (f.tile_height_mm ?? null) === null || (f.tile_width_mm ?? null) !== null, {
    message: 'tile width and height are both set or both empty',
  });
export type CreateCatalogueFinish = z.infer<typeof CreateCatalogueFinish>;

export const UpdateCatalogueFinish = z
  .object({
    label: finishFields.label.optional(),
    swatch_hex: finishFields.swatch_hex.optional(),
    surfaces: finishFields.surfaces.optional(),
    tile_width_mm: finishFields.tile_width_mm.optional(),
    tile_height_mm: finishFields.tile_height_mm.optional(),
    roughness: finishFields.roughness.optional(),
    metalness: finishFields.metalness.optional(),
    sheen: finishFields.sheen.optional(),
    finish_note: finishFields.finish_note.optional(),
  })
  .strict();
export type UpdateCatalogueFinish = z.infer<typeof UpdateCatalogueFinish>;

/**
 * Attach a map (DS-033 task 12, BF-092 deviation D-DS-309): a library file a staff member already
 * uploaded through the content library's holder-owned upload, under an existing licence. The
 * server reads the file's sniffed type, size and pixel size; it never trusts the client and never
 * fetches a URL.
 */
export const AttachFinishMap = z.object({ file_id: z.uuid(), licence_id: z.uuid() }).strict();
export type AttachFinishMap = z.infer<typeof AttachFinishMap>;

/** Simple mode shows at most this many named swatches per surface (BF-092, D-BF-0923). */
export const SIMPLE_FINISHES_PER_SURFACE = 8;
