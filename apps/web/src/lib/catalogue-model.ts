import type {
  AdminCatalogueProduct,
  CataloguePrice,
  CatalogueImportResult,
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
