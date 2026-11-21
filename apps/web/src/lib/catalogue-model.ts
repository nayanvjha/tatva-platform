import type {
  AdminCatalogueProduct,
  CatalogueAssetKind,
  CatalogueEventKind,
  CatalogueMissing,
  CataloguePermission,
  CataloguePermissionState,
  CataloguePrice,
  CatalogueImportResult,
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
  return kinds.size === 0 ? 'No sizes' : "Mixed: some maker's sizes, some demo sizes";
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
  >,
): string {
  const uses = [
    p.allow_display && 'show',
    p.allow_download && 'download',
    p.allow_transform && 'edit or crop',
    p.allow_commercial && 'use commercially',
    p.allow_ai_training && 'train AI',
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
