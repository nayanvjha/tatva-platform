import type {
  AdminCatalogueProduct,
  CatalogueAssetKind,
  CatalogueEventKind,
  CatalogueMissing,
  CataloguePermission,
  CataloguePermissionState,
  CataloguePrice,
  CatalogueImportResult,
  CatalogueFieldHow,
  CatalogueIngestErrorCode,
  CatalogueIngestImageReason,
  CatalogueIngestImageStatus,
  CatalogueIngestMessage,
  CatalogueIngestRowOutcome,
  CatalogueIngestStatus,
  CatalogueRightsState,
  CatalogueReviewState,
  CatalogueSourceKind,
  CatalogueSupplierStatus,
  SizeProvenance,
} from '@tatva/contracts';

/**
 * DS-032 console words and paths (BF-092). Every size names where it came from (D-AID-07
 * wording); every price names its date, source, city and type and says it is not a quote.
 */
export const CATALOGUE_PATH = '/studio/catalogue';
export const CATALOGUE_IMPORT_PATH = `${CATALOGUE_PATH}/import`;
export const CATALOGUE_FINISHES_PATH = `${CATALOGUE_PATH}/finishes`;

export const PROVENANCE_LABEL: Record<SizeProvenance, string> = {
  manufacturer_confirmed: "Maker's size",
  demo_template: 'Demo size, edit to match your product',
  supplier_stated: "Supplier's stated size, not confirmed by the maker",
};

const PRICE_TYPE: Record<CataloguePrice['price_type'], string> = {
  mrp: 'MRP',
  list: 'list price',
  retailer_advertised: 'retailer advertised',
};

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

const cityName = (slug: string) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** "Price seen 3 Nov 2026, Example Store, Bengaluru (MRP). Not a quote." Staff screens only. */
export function priceLine(
  p: Pick<CataloguePrice, 'observed_on' | 'source' | 'city' | 'price_type'>,
) {
  return `Price seen ${day(p.observed_on)}, ${p.source}, ${cityName(p.city)} (${PRICE_TYPE[p.price_type]}). Not a quote.`;
}

/** The size provenance a product's variants carry, in words ("Maker's size", "Mixed"). */
export function productProvenance(p: Pick<AdminCatalogueProduct, 'variants'>): string {
  const kinds = new Set(p.variants.map((v) => v.size_provenance));
  if (kinds.size === 1) return PROVENANCE_LABEL[[...kinds][0]!];
  return kinds.size === 0 ? 'No sizes' : 'Mixed: sizes from more than one kind of source';
}

/** Honest stages of an import (real stages, no percentages). */
export const IMPORT_STAGES = {
  reading: 'Reading file',
  checking: 'Checking rows',
  writing: 'Writing',
} as const;

export const IMPORT_COPY = {
  check: 'Check the file',
  import: 'Import',
  checkFirst: 'Check the file first',
  changed: 'The file changed since it was checked. Check it again.',
  clean: (n: number) => `${n} ${n === 1 ? 'row' : 'rows'} checked. No problems. You can import.`,
  problems: (n: number) =>
    `${n} ${n === 1 ? 'row has' : 'rows have'} problems. Nothing was written.`,
  written: (n: number) => `${n} ${n === 1 ? 'row' : 'rows'} imported.`,
} as const;

/** The cell as shown in the error table: at most 60 characters. */
export const cellText = (v: string) => (v.length > 60 ? `${v.slice(0, 59)}…` : v);

/**
 * "Import" is enabled only after a clean dry run of the same content (compared by its SHA-256),
 * and says why otherwise. Pure, for the page and its test.
 */
export function importGate(
  lastCheck: Pick<CatalogueImportResult, 'dry_run' | 'errors' | 'content_sha256' | 'kind'> | null,
  currentSha: string | null,
  kind: CatalogueImportResult['kind'],
): { ready: boolean; why: string | null } {
  if (!lastCheck || !lastCheck.dry_run || lastCheck.kind !== kind)
    return { ready: false, why: IMPORT_COPY.checkFirst };
  if (lastCheck.errors.length > 0) return { ready: false, why: IMPORT_COPY.checkFirst };
  if (!currentSha || currentSha !== lastCheck.content_sha256)
    return { ready: false, why: IMPORT_COPY.changed };
  return { ready: true, why: null };
}

/** SHA-256 of the text as hex (the server hashes the same UTF-8 bytes). */
export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------------------------
// EC-004 (TATVA-DOCS/36 Prompt 004): review, suppliers, sources and permissions. Plain words for
// staff; no technical terms on screen.

export const CATALOGUE_REVIEW_PATH = `${CATALOGUE_PATH}/review`;
export const CATALOGUE_SOURCES_PATH = `${CATALOGUE_PATH}/sources`;
export const CATALOGUE_BRANDS_PATH = `${CATALOGUE_PATH}/brands`;
export const SUPPLIERS_PATH = '/suppliers';
/** EC-017: one supplier's members and profile change (EC-A-06). */
export const supplierAdminPath = (id: string) => `${SUPPLIERS_PATH}/${encodeURIComponent(id)}`;
export const productPath = (id: string) => `${CATALOGUE_PATH}/products/${encodeURIComponent(id)}`;

export const REVIEW_LABEL: Record<CatalogueReviewState, string> = {
  in_review: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Sent back',
};

export const MISSING_LABEL: Record<CatalogueMissing, string> = {
  source: 'No source',
  permission: 'No permission on file',
  price: 'No price',
  image: 'No image',
  size_evidence: 'Demo sizes',
};

export const SOURCE_KIND_LABEL: Record<CatalogueSourceKind, string> = {
  tatva_own: "Tatva's own",
  supplier_sheet: "Supplier's sheet",
  supplier_entry: "Supplier's own entry",
  maker_specification: "Maker's specification",
};

export const SUPPLIER_STATUS_LABEL: Record<CatalogueSupplierStatus, string> = {
  onboarding: 'Onboarding',
  active: 'Verified and listed',
  paused: 'Paused',
  ended: 'Ended',
};

export const PERMISSION_STATE_LABEL: Record<CataloguePermissionState, string> = {
  current: 'In force',
  not_started: 'Not started yet',
  expired: 'Ended',
  revoked: 'Revoked',
};

export const ASSET_KIND_LABEL: Record<CatalogueAssetKind, string> = {
  model_glb: '3D model',
  model_usdz: '3D model for iPhone',
  plan_symbol: 'Plan symbol',
};

export const EVENT_LABEL: Record<CatalogueEventKind, string> = {
  created: 'Entered by staff',
  imported: 'Imported from a file',
  corrected: 'Corrected',
  approved: 'Approved',
  rejected: 'Sent back',
  retired: 'Retired',
  restored: 'Restored',
  merged_away: 'Merged into another product',
  merged_in: 'Took in a duplicate',
  price_added: 'Price recorded',
  availability_set: 'Availability set',
  image_added: 'Image added',
  image_removed: 'Image removed',
};

/** "Show, sell" or "Nothing allowed": the uses a permission allows, in words. */
export function permittedUses(
  p: Pick<
    CataloguePermission,
    | 'allow_display'
    | 'allow_download'
    | 'allow_transform'
    | 'allow_commercial'
    | 'allow_ai_training'
  > &
    Partial<Pick<CataloguePermission, 'allow_server_fetch'>>,
): string {
  const uses = [
    p.allow_display && 'show',
    p.allow_download && 'download',
    p.allow_transform && 'edit or crop',
    p.allow_commercial && 'use commercially',
    p.allow_ai_training && 'train AI',
    p.allow_server_fetch && 'fetch from their web address',
  ].filter((x): x is string => !!x);
  if (uses.length === 0) return 'Nothing allowed';
  const line = uses.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** Why a product cannot be approved yet, in words, or null when it can. */
export function approveBlock(
  p: Pick<AdminCatalogueProduct, 'review_state' | 'status' | 'source' | 'maker_slug'>,
): string | null {
  if (p.maker_slug === 'tatva-demo') return 'Demo templates are fixed.';
  if (p.status !== 'active') return 'Restore it first.';
  if (p.review_state === 'approved') return null;
  if (!p.source) return 'Choose where this product comes from first.';
  if (!p.source.permission_on_file)
    return 'The source has no written permission on file. Record it on the Sources page first.';
  return null;
}

// ---------------------------------------------------------------------------------------------
// EC-005 (TATVA-DOCS/36 Prompt 005): imports (EC-A-04), rights and end dates (EC-A-05), and where
// each field came from. Plain words; real stages from the server, never a moving percentage.

export const CATALOGUE_IMPORTS_PATH = `${CATALOGUE_PATH}/imports`;
export const CATALOGUE_RIGHTS_PATH = `${CATALOGUE_PATH}/rights`;
export const importPath = (id: string) => `${CATALOGUE_IMPORTS_PATH}/${encodeURIComponent(id)}`;

export const INGEST_STATUS_LABEL: Record<CatalogueIngestStatus, string> = {
  queued: 'Waiting to start',
  running: 'Reading rows and photos',
  waiting_rate_limit: "Waiting for the supplier's hourly limit",
  completed: 'Finished',
  failed: 'Stopped with a problem',
  cancelled: 'Cancelled',
};

export const INGEST_ERROR_LABEL: Record<CatalogueIngestErrorCode, string> = {
  MAPPING_INCOMPLETE: 'Some fields have no column. Choose the columns and run it again.',
  FILE_UNREADABLE: 'The file could not be read.',
  FILE_EMPTY: 'The file has no rows under its header.',
  TOO_MANY_ROWS: 'The file has more rows than one import takes.',
  PERMISSION_MISSING: 'No written permission in force allows showing this source.',
  SOURCE_NOT_ACTIVE: 'The source or the supplier is not active.',
  FETCH_NOT_ALLOWED: 'The permission or the fetch address does not allow this feed.',
  FETCH_FAILED: 'The feed could not be fetched.',
  WORKER_ERROR: 'The import stopped unexpectedly. Run it again.',
};

export const ROW_OUTCOME_LABEL: Record<CatalogueIngestRowOutcome, string> = {
  ok: 'OK',
  warning: 'Imported, check the notes',
  error: 'Not imported',
  duplicate: 'Already in the catalogue',
};

export const IMAGE_STATUS_LABEL: Record<CatalogueIngestImageStatus, string> = {
  pending: 'Waiting',
  stored: 'Stored, waiting for the safety scan',
  duplicate: 'Same photo already stored, reused',
  refused: 'Not fetched',
  failed: 'Failed',
  skipped: 'Not fetched in a check',
};

export const IMAGE_REASON_LABEL: Record<CatalogueIngestImageReason, string> = {
  NOT_LICENSED: 'The permission does not allow downloading photos',
  HOST_NOT_ALLOWED: "Not under the supplier's fetch address",
  NO_FETCH_ADDRESS: 'The source has no fetch address',
  PERMISSION_ENDED: 'The permission ended during the import',
  NOT_AN_IMAGE: 'Not a JPEG, PNG or WebP photo',
  TOO_LARGE: 'Larger than 10 MB',
  TIMEOUT: 'The supplier did not answer in time',
  REDIRECT_REFUSED: 'The address sent us elsewhere, which is never followed',
  HTTP_ERROR: 'The supplier answered with an error',
  NETWORK: 'Network problem',
  PRODUCT_IMAGE_LIMIT: 'The product already has 20 photos',
  DRY_RUN: 'A check does not fetch photos',
  CANCELLED: 'The import was cancelled',
};

export const FIELD_LABEL: Record<string, string> = {
  brand: 'Brand',
  product_name: 'Product name',
  category: 'Category',
  styles: 'Styles',
  description: 'Description',
  maker_sku: "Maker's code",
  variant_label: 'Size name',
  dimensions: 'Size (width x depth x height)',
  width: 'Width',
  depth: 'Depth',
  height: 'Height',
  width_mm: 'Width',
  depth_mm: 'Depth',
  height_mm: 'Height',
  size_unit: 'Size unit',
  gtin: 'Barcode (GTIN)',
  front_access: 'Front access',
  price: 'Price',
  price_city: 'Price city',
  price_date: 'Price date',
  price_type: 'Price type',
  image_urls: 'Photo addresses',
};

export const HOW_LABEL: Record<CatalogueFieldHow, string> = {
  as_written: 'As written',
  parsed: 'Read from the text',
  guessed: 'Guessed, check it',
  default: 'Default',
  generated: 'Made by Tatva from other fields',
};

export const RIGHTS_STATE_LABEL: Record<CatalogueRightsState, string> = {
  current: 'In force',
  expiring: 'Ends soon',
  not_started: 'Not started yet',
  expired: 'Ended',
  revoked: 'Revoked',
};

/** The import's counts in one line ("12 rows: 9 OK, 2 with notes, 1 not imported"). */
export function ingestCounts(j: {
  rows_total: number;
  rows_ok: number;
  rows_warned: number;
  rows_failed: number;
  rows_duplicate: number;
}): string {
  if (j.rows_total === 0) return 'No rows read yet';
  const parts = [
    `${j.rows_ok} OK`,
    j.rows_warned ? `${j.rows_warned} with notes` : null,
    j.rows_failed ? `${j.rows_failed} not imported` : null,
    j.rows_duplicate ? `${j.rows_duplicate} already in the catalogue` : null,
  ].filter(Boolean);
  return `${j.rows_total} ${j.rows_total === 1 ? 'row' : 'rows'}: ${parts.join(', ')}`;
}

/** A spreadsheet-safe CSV cell: quoted, and a leading =, +, - or @ neutralised. */
function csvCell(v: string): string {
  const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** The error report as CSV: one line per problem, with the row, field, code and fix. */
export function ingestErrorCsv(
  rows: readonly { row: number; outcome: string; messages: readonly CatalogueIngestMessage[] }[],
): string {
  const lines = [['row', 'outcome', 'field', 'severity', 'code', 'message'].join(',')];
  for (const r of rows)
    for (const m of r.messages)
      lines.push(
        [String(r.row), r.outcome, m.field, m.severity, m.code, m.message].map(csvCell).join(','),
      );
  return `${lines.join('\n')}\n`;
}

/** A starter sheet for suppliers (header and one TEST row to replace). */
export const INGEST_TEMPLATE_CSV =
  'Brand,Product Name,Category,SKU,Dimensions,Size Unit,GTIN,Front Access,Price,Price City,Price Date,Price Type,Image URLs,Description\n' +
  'TEST brand,TEST product name,bed,TEST-001,165 x 210 x 90,cm,,none,,,,,,Replace this row with your own products\n';
