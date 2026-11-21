import { z } from './zod';

/**
 * EC-005 (0.107.0, TATVA-DOCS/36 Prompt 005): catalogue ingestion. Staff shapes only.
 *
 * - A supplier sheet (CSV or Excel) or a permitted feed is imported as a background job for one
 *   source. The source must have a written permission in force that allows display (D-EC-05); a
 *   feed, and any product photo, also needs the permission's "server may fetch" use and an address
 *   under the source's `fetch_base_url`. Nothing is fetched from anywhere else.
 * - Each column of the sheet is mapped to a catalogue field (a suggested mapping comes from the
 *   column names). Every row is validated and reported: ok, warning, error or duplicate.
 * - Every imported product lands in the review queue. Nothing is published by an import.
 * - Each field keeps its provenance (source, import, row, column, and how it was read).
 */

const isoDate = z.iso.date();
const isoInstant = z.iso.datetime({ offset: false });
const citySlug = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/);

/** The catalogue fields a sheet column can be mapped to. */
export const CATALOGUE_INGEST_FIELDS = [
  'brand',
  'product_name',
  'category',
  'styles',
  'description',
  'maker_sku',
  'variant_label',
  'dimensions',
  'width',
  'depth',
  'height',
  'size_unit',
  'gtin',
  'front_access',
  'price',
  'price_city',
  'price_date',
  'price_type',
  'image_urls',
] as const;
export const CatalogueIngestField = z.enum(CATALOGUE_INGEST_FIELDS);
export type CatalogueIngestField = z.infer<typeof CatalogueIngestField>;

/**
 * A field is required when no row can be imported without it. A size needs either
 * `dimensions` or all of `width`, `depth` and `height`; `category` may be guessed from the name.
 */
export const CATALOGUE_INGEST_REQUIRED: readonly CatalogueIngestField[] = ['brand', 'product_name'];

/** Field to column name (as written in the sheet's first row). */
export const CatalogueIngestMapping = z
  .partialRecord(CatalogueIngestField, z.string().trim().min(1).max(120))
  .refine((m) => Object.keys(m).length <= CATALOGUE_INGEST_FIELDS.length, {
    message: 'Too many fields.',
  });
export type CatalogueIngestMapping = z.infer<typeof CatalogueIngestMapping>;

export const CatalogueIngestKind = z.enum(['sheet', 'feed']);
export type CatalogueIngestKind = z.infer<typeof CatalogueIngestKind>;

export const CatalogueIngestFormat = z.enum(['csv', 'xlsx', 'json']);
export type CatalogueIngestFormat = z.infer<typeof CatalogueIngestFormat>;

export const CatalogueIngestStatus = z.enum([
  'queued',
  'running',
  'waiting_rate_limit',
  'completed',
  'failed',
  'cancelled',
]);
export type CatalogueIngestStatus = z.infer<typeof CatalogueIngestStatus>;

/** Why a whole job failed (a row's problems are in the row report, not here). */
export const CatalogueIngestErrorCode = z.enum([
  'MAPPING_INCOMPLETE',
  'FILE_UNREADABLE',
  'FILE_EMPTY',
  'TOO_MANY_ROWS',
  'PERMISSION_MISSING',
  'SOURCE_NOT_ACTIVE',
  'FETCH_NOT_ALLOWED',
  'FETCH_FAILED',
  'WORKER_ERROR',
]);
export type CatalogueIngestErrorCode = z.infer<typeof CatalogueIngestErrorCode>;

/** One problem with one field of one row. */
export const CatalogueIngestMessageCode = z.enum([
  'REQUIRED',
  'TOO_LONG',
  'FORMULA',
  'UNKNOWN_CATEGORY',
  'CATEGORY_GUESSED',
  'SIZE_MISSING',
  'SIZE_UNREADABLE',
  'SIZE_RANGE',
  'SIZE_ORDER_ASSUMED',
  'UNIT_ASSUMED',
  'GTIN_INVALID',
  'FRONT_ACCESS_DEFAULT',
  'PRICE_UNREADABLE',
  'PRICE_CURRENCY',
  'PRICE_SOURCE_MISSING',
  'PRICE_FUTURE_DATE',
  'PRICE_UNKNOWN_CITY',
  'PRICE_TYPE_DEFAULT',
  'IMAGE_URL_INVALID',
  'IMAGE_LIMIT',
  'IMAGE_NOT_LICENSED',
  'DUPLICATE_IN_FILE',
  'CONFLICT_IN_FILE',
  'ALREADY_IN_CATALOGUE',
  'POSSIBLE_DUPLICATE',
  'STYLE_INVALID',
]);
export type CatalogueIngestMessageCode = z.infer<typeof CatalogueIngestMessageCode>;

export const CatalogueIngestSeverity = z.enum(['error', 'warning']);
export type CatalogueIngestSeverity = z.infer<typeof CatalogueIngestSeverity>;

export const CatalogueIngestMessage = z
  .object({
    field: z.string().min(1).max(40),
    code: CatalogueIngestMessageCode,
    severity: CatalogueIngestSeverity,
    message: z.string().max(240),
  })
  .strict();
export type CatalogueIngestMessage = z.infer<typeof CatalogueIngestMessage>;

/** A sheet is sent as base64 text; 8 MiB of sheet at most (the `limits.catalogue_import` cap applies first). */
const base64 = z
  .string()
  .min(4)
  .max(11_200_000)
  .regex(/^[A-Za-z0-9+/]+=*$/, { message: 'The file must be sent as base64.' });
const fileName = z.string().trim().min(1).max(200);

const commonStart = {
  source_id: z.uuid(),
  mapping: CatalogueIngestMapping.optional(),
  /** The city and date a sheet's prices hold for, when the sheet has no such columns. */
  price_city: citySlug.optional(),
  price_observed_on: isoDate.optional(),
  /** A check: rows are read, validated and reported; nothing is written to the catalogue. */
  dry_run: z.boolean().default(false),
};

/** `POST /admin/studio/catalogue/ingest/preview`: the columns, a few rows and a suggested mapping. */
export const PreviewCatalogueSheet = z
  .object({ file_name: fileName, content_base64: base64 })
  .strict();
export type PreviewCatalogueSheet = z.infer<typeof PreviewCatalogueSheet>;

export const CatalogueSheetPreview = z
  .object({
    format: CatalogueIngestFormat,
    headers: z.array(z.string().max(200)).max(80),
    sample: z.array(z.array(z.string().max(200)).max(80)).max(5),
    rows_total: z.number().int().min(0),
    suggested_mapping: CatalogueIngestMapping,
    /** Fields the suggested mapping still lacks (a size counts once). */
    missing: z.array(z.string()).max(10),
  })
  .strict();
export type CatalogueSheetPreview = z.infer<typeof CatalogueSheetPreview>;

/** `POST /admin/studio/catalogue/ingest/sheet`. */
export const StartCatalogueSheetIngest = z
  .object({ ...commonStart, file_name: fileName, content_base64: base64 })
  .strict();
export type StartCatalogueSheetIngest = z.infer<typeof StartCatalogueSheetIngest>;

/** `POST /admin/studio/catalogue/ingest/feed`: a feed under the source's fetch address. */
export const StartCatalogueFeedIngest = z
  .object({
    ...commonStart,
    feed_url: z
      .string()
      .trim()
      .max(500)
      .regex(/^https:\/\/[^\s@]+$/, { message: 'Use an https address.' }),
  })
  .strict();
export type StartCatalogueFeedIngest = z.infer<typeof StartCatalogueFeedIngest>;

/** `POST /admin/studio/catalogue/ingest/{id}/retry`: run a failed, cancelled or checked import again. */
export const RetryCatalogueIngest = z
  .object({
    mapping: CatalogueIngestMapping.optional(),
    /** Set false to run a clean check for real. */
    dry_run: z.boolean().optional(),
  })
  .strict();
export type RetryCatalogueIngest = z.infer<typeof RetryCatalogueIngest>;

export const AdminCatalogueIngestJob = z
  .object({
    id: z.uuid(),
    kind: CatalogueIngestKind,
    source_id: z.uuid(),
    source_name: z.string(),
    supplier_name: z.string().nullable(),
    status: CatalogueIngestStatus,
    format: CatalogueIngestFormat.nullable(),
    file_name: z.string().nullable(),
    feed_url: z.string().nullable(),
    content_sha256: z.string().nullable(),
    dry_run: z.boolean(),
    mapping: CatalogueIngestMapping,
    headers: z.array(z.string()).max(80),
    price_city: z.string().nullable(),
    price_observed_on: isoDate.nullable(),
    attempts: z.number().int().min(0),
    rows_total: z.number().int().min(0),
    rows_ok: z.number().int().min(0),
    rows_warned: z.number().int().min(0),
    rows_failed: z.number().int().min(0),
    rows_duplicate: z.number().int().min(0),
    products_created: z.number().int().min(0),
    variants_created: z.number().int().min(0),
    prices_added: z.number().int().min(0),
    images_stored: z.number().int().min(0),
    images_pending: z.number().int().min(0),
    images_refused: z.number().int().min(0),
    images_failed: z.number().int().min(0),
    error_code: CatalogueIngestErrorCode.nullable(),
    error_detail: z.string().nullable(),
    /** Whether "Run again" is offered (failed, cancelled, or a check, with its file still held). */
    can_retry: z.boolean(),
    can_cancel: z.boolean(),
    reason: z.string(),
    created_at: isoInstant,
    started_at: isoInstant.nullable(),
    finished_at: isoInstant.nullable(),
  })
  .strict();
export type AdminCatalogueIngestJob = z.infer<typeof AdminCatalogueIngestJob>;

export const AdminCatalogueIngestJobList = z
  .object({ data: z.array(AdminCatalogueIngestJob).max(100) })
  .strict();
export type AdminCatalogueIngestJobList = z.infer<typeof AdminCatalogueIngestJobList>;

export const CatalogueIngestRowOutcome = z.enum(['ok', 'warning', 'error', 'duplicate']);
export type CatalogueIngestRowOutcome = z.infer<typeof CatalogueIngestRowOutcome>;

export const AdminCatalogueIngestRow = z
  .object({
    row: z.number().int().min(1),
    outcome: CatalogueIngestRowOutcome,
    product_id: z.uuid().nullable(),
    matched_product_id: z.uuid().nullable(),
    product_name: z.string().nullable(),
    messages: z.array(CatalogueIngestMessage).max(40),
  })
  .strict();
export type AdminCatalogueIngestRow = z.infer<typeof AdminCatalogueIngestRow>;

export const CatalogueIngestImageStatus = z.enum([
  'pending',
  'stored',
  'duplicate',
  'refused',
  'failed',
  'skipped',
]);
export type CatalogueIngestImageStatus = z.infer<typeof CatalogueIngestImageStatus>;

/** Why a photo was not stored. */
export const CatalogueIngestImageReason = z.enum([
  'NOT_LICENSED',
  'HOST_NOT_ALLOWED',
  'NO_FETCH_ADDRESS',
  'PERMISSION_ENDED',
  'NOT_AN_IMAGE',
  'TOO_LARGE',
  'TIMEOUT',
  'REDIRECT_REFUSED',
  'HTTP_ERROR',
  'NETWORK',
  'PRODUCT_IMAGE_LIMIT',
  'DRY_RUN',
  'CANCELLED',
]);
export type CatalogueIngestImageReason = z.infer<typeof CatalogueIngestImageReason>;

export const AdminCatalogueIngestImage = z
  .object({
    id: z.uuid(),
    row: z.number().int().min(1),
    product_id: z.uuid().nullable(),
    /** Stored as text; shown, never linked from the console. */
    url: z.string(),
    status: CatalogueIngestImageStatus,
    reason: CatalogueIngestImageReason.nullable(),
    file_id: z.uuid().nullable(),
  })
  .strict();
export type AdminCatalogueIngestImage = z.infer<typeof AdminCatalogueIngestImage>;

/** EC-A-04 report: the job, every row and every photo (capped). */
export const AdminCatalogueIngestReport = z
  .object({
    job: AdminCatalogueIngestJob,
    rows: z.array(AdminCatalogueIngestRow).max(5_000),
    images: z.array(AdminCatalogueIngestImage).max(2_000),
  })
  .strict();
export type AdminCatalogueIngestReport = z.infer<typeof AdminCatalogueIngestReport>;

/** EC-A-05: a written permission with what depends on it. */
export const CatalogueRightsState = z.enum([
  'current',
  'expiring',
  'not_started',
  'expired',
  'revoked',
]);
export type CatalogueRightsState = z.infer<typeof CatalogueRightsState>;

export const AdminCatalogueRightsRow = z
  .object({
    permission_id: z.uuid(),
    source_id: z.uuid(),
    source_name: z.string(),
    supplier_name: z.string().nullable(),
    state: CatalogueRightsState,
    granted_on: isoDate,
    expires_on: isoDate.nullable(),
    /** Days until the end date (negative once ended), or null without one. */
    days_left: z.number().int().nullable(),
    revoked_at: isoInstant.nullable(),
    removal_terms: z.string().nullable(),
    allow_server_fetch: z.boolean(),
    products: z.number().int().min(0),
    approved_products: z.number().int().min(0),
    images: z.number().int().min(0),
  })
  .strict();
export type AdminCatalogueRightsRow = z.infer<typeof AdminCatalogueRightsRow>;

export const AdminCatalogueRights = z
  .object({
    /** A permission counts as "expiring" this many days before its end date. */
    expiring_within_days: z.number().int().min(1),
    data: z.array(AdminCatalogueRightsRow).max(500),
  })
  .strict();
export type AdminCatalogueRights = z.infer<typeof AdminCatalogueRights>;

export const CatalogueImagesRemoved = z
  .object({ permission_id: z.uuid(), removed: z.number().int().min(0) })
  .strict();
export type CatalogueImagesRemoved = z.infer<typeof CatalogueImagesRemoved>;
