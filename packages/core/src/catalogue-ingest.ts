// The shapes below repeat `@tatva/contracts` (`catalogue-ingest.ts`, `catalogue.ts`, `design.ts`)
// as plain types, so this package keeps no schema import; the contracts accept them as they are.
export type CatalogueIngestField =
  | 'brand'
  | 'product_name'
  | 'category'
  | 'styles'
  | 'description'
  | 'maker_sku'
  | 'variant_label'
  | 'dimensions'
  | 'width'
  | 'depth'
  | 'height'
  | 'size_unit'
  | 'gtin'
  | 'front_access'
  | 'price'
  | 'price_city'
  | 'price_date'
  | 'price_type'
  | 'image_urls';
type CatalogueIngestMapping = Partial<Record<CatalogueIngestField, string>>;
type CatalogueFieldHow = 'as_written' | 'parsed' | 'guessed' | 'default' | 'generated';
type FrontAccess = 'none' | 'hinged_doors' | 'sliding_doors' | 'drawers' | 'seat';
type CataloguePriceType = 'mrp' | 'list' | 'retailer_advertised';
export type CatalogueIngestMessageCode =
  | 'REQUIRED'
  | 'TOO_LONG'
  | 'FORMULA'
  | 'UNKNOWN_CATEGORY'
  | 'CATEGORY_GUESSED'
  | 'SIZE_MISSING'
  | 'SIZE_UNREADABLE'
  | 'SIZE_RANGE'
  | 'SIZE_ORDER_ASSUMED'
  | 'UNIT_ASSUMED'
  | 'GTIN_INVALID'
  | 'FRONT_ACCESS_DEFAULT'
  | 'PRICE_UNREADABLE'
  | 'PRICE_CURRENCY'
  | 'PRICE_SOURCE_MISSING'
  | 'PRICE_FUTURE_DATE'
  | 'PRICE_UNKNOWN_CITY'
  | 'PRICE_TYPE_DEFAULT'
  | 'IMAGE_URL_INVALID'
  | 'IMAGE_LIMIT'
  | 'IMAGE_NOT_LICENSED'
  | 'DUPLICATE_IN_FILE'
  | 'CONFLICT_IN_FILE'
  | 'ALREADY_IN_CATALOGUE'
  | 'POSSIBLE_DUPLICATE'
  | 'STYLE_INVALID';
export interface CatalogueIngestRowMessage {
  field: string;
  code: CatalogueIngestMessageCode;
  severity: 'error' | 'warning';
  message: string;
}
type CatalogueIngestMessage = CatalogueIngestRowMessage;

import { isFormulaCell } from './csv';

/**
 * EC-005 (TATVA-DOCS/36 Prompt 005): the plain rules that turn one row of a supplier's sheet into
 * catalogue values, shared by the API (sheet preview) and the worker (the import job). No I/O and
 * no guessing beyond what is labelled: a guessed category or an assumed unit or size order is
 * always reported as a warning, so staff check it in the review queue. Nothing here is set by a
 * model.
 */

// ---------------------------------------------------------------------------------------------
// Words

/** Lower-case, letters and numbers only, single spaces. */
export function plainWords(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** A slug of 2 to `max` characters (`a-z`, `0-9`, `-`), or '' when nothing is left. */
export function slugify(text: string, max = 60): string {
  const s = plainWords(text).replace(/ /g, '-').slice(0, max).replace(/-+$/, '');
  return s.length >= 2 ? s : '';
}

// ---------------------------------------------------------------------------------------------
// Field mapping

const ALIASES: Record<CatalogueIngestField, readonly string[]> = {
  brand: ['brand', 'brand name', 'make', 'manufacturer', 'maker', 'company'],
  product_name: ['product name', 'product', 'name', 'title', 'item', 'item name', 'product title'],
  category: ['category', 'product type', 'type', 'sub category', 'subcategory', 'department'],
  styles: ['style', 'styles'],
  description: ['description', 'details', 'product description', 'long description'],
  maker_sku: [
    'sku',
    'sku code',
    'model',
    'model no',
    'model number',
    'item code',
    'product code',
    'article',
    'article no',
    'code',
    'mpn',
  ],
  variant_label: ['variant', 'variant name', 'size name', 'size label', 'option'],
  dimensions: [
    'dimensions',
    'dimension',
    'size',
    'overall size',
    'overall dimensions',
    'measurements',
    'dimensions w x d x h',
    'w x d x h',
    'l x b x h',
  ],
  width: ['width', 'w', 'length', 'l'],
  depth: ['depth', 'd', 'breadth', 'b'],
  height: ['height', 'h'],
  size_unit: ['unit', 'units', 'size unit', 'dimension unit', 'uom'],
  gtin: ['gtin', 'ean', 'barcode', 'upc', 'ean code', 'gtin 13', 'ean 13'],
  front_access: ['front access', 'opening', 'door type', 'opening type'],
  price: ['price', 'mrp', 'list price', 'selling price', 'price inr', 'rate', 'amount', 'price rs'],
  price_city: ['city', 'price city', 'location'],
  price_date: ['price date', 'date', 'as of', 'valid from', 'price as of'],
  price_type: ['price type'],
  image_urls: [
    'image',
    'images',
    'image url',
    'image urls',
    'photo',
    'photos',
    'image link',
    'image links',
    'picture',
    'pictures',
  ],
};

/** A header without a unit in brackets: "Width (cm)" reads "width". */
function headerKey(header: string): string {
  return plainWords(header.replace(/\(([^)]*)\)|\[([^\]]*)\]/g, ' '));
}

/** The unit a header names, for example "Width (cm)" or "Height in inches". */
export function headerUnit(header: string): LengthUnit | null {
  const m = /\(([^)]*)\)|\[([^\]]*)\]|\bin\s+([a-z"]+)/i.exec(header);
  const word = String(m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  return word ? unitOf(word) : null;
}

/**
 * The mapping a sheet's first row suggests: a column whose name (without a unit in brackets) is a
 * known name for a field. Each column maps to at most one field and each field to one column.
 */
export function suggestIngestMapping(headers: readonly string[]): CatalogueIngestMapping {
  const out: CatalogueIngestMapping = {};
  const used = new Set<number>();
  const keys = headers.map(headerKey);
  for (const field of Object.keys(ALIASES) as CatalogueIngestField[]) {
    for (const alias of ALIASES[field]) {
      const i = keys.findIndex((k, j) => !used.has(j) && k === alias);
      if (i >= 0) {
        out[field] = headers[i]!.trim();
        used.add(i);
        break;
      }
    }
  }
  // "Price" and "MRP" both present: MRP is the type of the price column only when named so.
  return out;
}

/** Fields a mapping still lacks: the brand, the name and a size (one combined or all three). */
export function missingIngestFields(m: CatalogueIngestMapping): string[] {
  const missing: string[] = [];
  if (!m.brand) missing.push('brand');
  if (!m.product_name) missing.push('product_name');
  if (!m.dimensions && !(m.width && m.depth && m.height)) missing.push('dimensions');
  return missing;
}

// ---------------------------------------------------------------------------------------------
// Sizes

export type LengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
const UNIT_MM: Record<LengthUnit, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };

/** A unit word as written ("cm", "inches", '"', "ft"), or null. */
export function unitOf(word: string): LengthUnit | null {
  const w = word.toLowerCase().replace(/[.\s]/g, '').replace(/[”″]/g, '"');
  if (['mm', 'millimetre', 'millimetres', 'millimeter', 'millimeters'].includes(w)) return 'mm';
  if (['cm', 'cms', 'centimetre', 'centimetres', 'centimeter', 'centimeters'].includes(w))
    return 'cm';
  if (['m', 'metre', 'metres', 'meter', 'meters', 'mtr', 'mtrs'].includes(w)) return 'm';
  if (['in', 'inch', 'inches', '"'].includes(w)) return 'in';
  if (['ft', 'feet', 'foot', "'"].includes(w)) return 'ft';
  return null;
}

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const UNIT_RE = String.raw`(mm|cms?|centimet(?:re|er)s?|millimet(?:re|er)s?|met(?:re|er)s?|mtrs?|m|inch(?:es)?|in|ft|feet|foot|"|'|”|″)?`;

export interface ParsedSize {
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  /** True when the cell named width, depth and height; false when the order was assumed. */
  labelled: boolean;
  /** The unit used and whether it was written in the cell or header, or assumed. */
  unit: LengthUnit;
  unit_assumed: boolean;
}

function toMm(value: number, unit: LengthUnit): number {
  return Math.round(value * UNIT_MM[unit]);
}

function cleanSizeText(text: string): string {
  return text.toLowerCase().replace(/[×*]/g, 'x').replace(/,/g, '.').replace(/\s+/g, ' ').trim();
}

/**
 * Reads "W 180 x D 90 x H 75 cm", "180 x 90 x 75 cm", "L180 x B90 x H75" or "72 x 36 x 30 in".
 * Length (L) reads as width and breadth (B) as depth, as Indian sheets write them. With no unit in
 * the cell, the header or the unit column, a size is read in millimetres only when every number is
 * at least 300 (then flagged as assumed); smaller numbers need the unit, so null is returned.
 */
export function parseDimensions(
  text: string,
  unitHint: LengthUnit | null = null,
): ParsedSize | null {
  const t = cleanSizeText(text);
  if (!t) return null;
  // A label letter starts a word, or follows the "x" between two sizes ("W180xD90xH75").
  const labelled = new RegExp(
    String.raw`(?<![a-wyz])([wdhlb])\s*[:=.]?\s*${NUM}\s*${UNIT_RE}`,
    'g',
  );
  const found: Record<string, { v: number; u: LengthUnit | null }> = {};
  for (const m of t.matchAll(labelled)) {
    const key = m[1] === 'l' ? 'w' : m[1] === 'b' ? 'd' : m[1]!;
    found[key] ??= { v: Number(m[2]), u: m[3] ? unitOf(m[3]) : null };
  }
  const trailing = new RegExp(String.raw`${NUM}\s*\(?([wdhlb])\)?`, 'g');
  if (!found.w || !found.d || !found.h)
    for (const m of t.matchAll(trailing)) {
      const key = m[2] === 'l' ? 'w' : m[2] === 'b' ? 'd' : m[2]!;
      found[key] ??= { v: Number(m[1]), u: null };
    }
  let values: number[];
  let units: (LengthUnit | null)[];
  let isLabelled: boolean;
  if (found.w && found.d && found.h) {
    values = [found.w.v, found.d.v, found.h.v];
    units = [found.w.u, found.d.u, found.h.u];
    isLabelled = true;
  } else {
    const parts = t.split(/\s*x\s*/);
    if (parts.length !== 3) return null;
    const cell = new RegExp(String.raw`^${NUM}\s*${UNIT_RE}$`);
    const read = parts.map((p) => cell.exec(p.trim()));
    if (read.some((r) => !r)) return null;
    values = read.map((r) => Number(r![1]));
    units = read.map((r) => (r![2] ? unitOf(r![2]) : null));
    isLabelled = false;
  }
  const written = units.find((u) => u !== null) ?? null;
  const tail = /\b(mm|cms?|m|inch(?:es)?|in|ft|feet)\s*$/.exec(t);
  const unit = written ?? (tail ? unitOf(tail[1]!) : null) ?? unitHint;
  if (unit) {
    const [w, d, h] = values.map((v, i) => toMm(v, units[i] ?? unit));
    return {
      width_mm: w!,
      depth_mm: d!,
      height_mm: h!,
      labelled: isLabelled,
      unit,
      unit_assumed: false,
    };
  }
  if (values.every((v) => v >= 300)) {
    const [w, d, h] = values.map((v) => Math.round(v));
    return {
      width_mm: w!,
      depth_mm: d!,
      height_mm: h!,
      labelled: isLabelled,
      unit: 'mm',
      unit_assumed: true,
    };
  }
  return null;
}

/** One length ("180 cm", "1800", "72 in"), with the same unit rule as `parseDimensions`. */
export function parseLength(
  text: string,
  unitHint: LengthUnit | null = null,
): { mm: number; unit_assumed: boolean } | null {
  const t = cleanSizeText(text);
  const m = new RegExp(String.raw`^${NUM}\s*${UNIT_RE}$`).exec(t);
  if (!m) return null;
  const unit = (m[2] ? unitOf(m[2]) : null) ?? unitHint;
  const v = Number(m[1]);
  if (unit) return { mm: toMm(v, unit), unit_assumed: false };
  if (v >= 300) return { mm: Math.round(v), unit_assumed: true };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Prices and dates

export type ParsedPrice = { paise: number } | { error: 'unreadable' | 'currency' };

/**
 * Reads "₹12,499", "Rs. 12,499.00", "INR 12499", "12499/-" or "1.25 lakh" as paise. Another
 * currency ($, €, £, USD, EUR, GBP) is refused, never converted.
 */
export function parsePricePaise(text: string): ParsedPrice {
  const t = text.toLowerCase().trim();
  if (!t) return { error: 'unreadable' };
  if (/[$€£]|\b(usd|eur|gbp|aed|sgd)\b/.test(t)) return { error: 'currency' };
  let multiplier = 1;
  let s = t
    .replace(/₹|\binr\b|\brs\.?|\/-|\s/g, '')
    .replace(/,/g, '')
    .replace(/^\.+/, '');
  const lakh = /^(\d+(?:\.\d+)?)(lakhs?|lacs?|l)$/.exec(s);
  if (lakh) {
    s = lakh[1]!;
    multiplier = 100_000;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s) && !(lakh && /^\d+(\.\d+)?$/.test(s)))
    return { error: 'unreadable' };
  const paise = Math.round(Number(s) * multiplier * 100);
  if (!Number.isFinite(paise) || paise < 1) return { error: 'unreadable' };
  return { paise };
}

function validDay(y: number, m: number, d: number): string | null {
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

/** "2026-11-01", "01/11/2026" or "01-11-2026" (day first, as in India), or an Excel day number. */
export function parseSheetDate(text: string): string | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) return validDay(Number(m[3]), Number(m[2]), Number(m[1]));
  if (/^\d{5}$/.test(t)) {
    const n = Number(t);
    if (n < 30_000 || n > 80_000) return null;
    return new Date(Date.UTC(1899, 11, 30) + n * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Category, front access, price type, barcode

const CATEGORY_WORDS: readonly [string, string][] = [
  ['bed', 'bed'],
  ['beds', 'bed'],
  ['double bed', 'bed'],
  ['king bed', 'bed'],
  ['queen bed', 'bed'],
  ['single bed', 'bed'],
  ['wardrobe', 'wardrobe'],
  ['almirah', 'wardrobe'],
  ['closet', 'wardrobe'],
  ['cupboard', 'wardrobe'],
  ['side table', 'side_table'],
  ['bedside table', 'side_table'],
  ['night stand', 'side_table'],
  ['nightstand', 'side_table'],
  ['end table', 'side_table'],
  ['desk', 'desk'],
  ['study table', 'desk'],
  ['office table', 'desk'],
  ['writing table', 'desk'],
  ['computer table', 'desk'],
  ['chair', 'chair'],
  ['armchair', 'chair'],
  ['office chair', 'chair'],
  ['accent chair', 'chair'],
  ['lounge chair', 'chair'],
  ['dresser', 'dresser'],
  ['dressing table', 'dresser'],
  ['chest of drawers', 'dresser'],
  ['bench', 'bench'],
  ['sofa', 'sofa'],
  ['couch', 'sofa'],
  ['sectional', 'sofa'],
  ['sofa set', 'sofa'],
  ['sofa cum bed', 'sofa'],
  ['coffee table', 'coffee_table'],
  ['centre table', 'coffee_table'],
  ['center table', 'coffee_table'],
  ['tv unit', 'tv_unit'],
  ['tv cabinet', 'tv_unit'],
  ['tv stand', 'tv_unit'],
  ['entertainment unit', 'tv_unit'],
  ['rug', 'rug'],
  ['carpet', 'rug'],
  ['dhurrie', 'rug'],
  ['cot', 'cot'],
  ['crib', 'cot'],
  ['baby cot', 'cot'],
  ['bookshelf', 'bookshelf'],
  ['book shelf', 'bookshelf'],
  ['bookcase', 'bookshelf'],
  ['book rack', 'bookshelf'],
  ['console', 'console_table'],
  ['console table', 'console_table'],
  ['dining set', 'dining_set'],
  ['dining table', 'dining_table'],
  ['dining chair', 'dining_chair'],
  ['cabinet', 'cabinet'],
  ['sideboard', 'cabinet'],
  ['storage cabinet', 'cabinet'],
  ['crockery unit', 'cabinet'],
  ['kitchen base', 'kitchen_base'],
  ['base cabinet', 'kitchen_base'],
  ['wall cabinet', 'kitchen_wall'],
  ['kitchen wall', 'kitchen_wall'],
  ['appliance', 'appliance'],
  ['refrigerator', 'appliance'],
  ['fridge', 'appliance'],
  ['washing machine', 'appliance'],
  ['pooja unit', 'pooja_unit'],
  ['puja unit', 'pooja_unit'],
  ['mandir', 'pooja_unit'],
  ['shoe rack', 'shoe_rack'],
  ['shoe cabinet', 'shoe_rack'],
  ['vanity', 'vanity'],
  ['bathroom vanity', 'vanity'],
];
// Longest phrase first, so "dining chair" wins over "chair" and "coffee table" over "table".
const CATEGORY_BY_LENGTH = [...CATEGORY_WORDS].sort((a, b) => b[0].length - a[0].length);

/** The category a cell names exactly (a category slug or a known word for one), or null. */
export function matchCategory(value: string, categories: readonly string[]): string | null {
  const w = plainWords(value);
  if (!w) return null;
  const slug = w.replace(/ /g, '_');
  if (categories.includes(slug)) return slug;
  const hit = CATEGORY_WORDS.find(([word]) => word === w);
  return hit && categories.includes(hit[1]) ? hit[1] : null;
}

/** The category a phrase mentions (for example a product name "Sheesham queen bed"), or null. */
export function guessCategory(text: string, categories: readonly string[]): string | null {
  const w = ` ${plainWords(text)} `;
  for (const [word, cat] of CATEGORY_BY_LENGTH)
    if (w.includes(` ${word} `) && categories.includes(cat)) return cat;
  return null;
}

export function parseFrontAccess(value: string): FrontAccess | null {
  const w = plainWords(value);
  if (!w) return null;
  if (['none', 'open', 'no doors', 'na', 'n a'].includes(w)) return 'none';
  if (/sliding/.test(w)) return 'sliding_doors';
  if (/hinged|door|shutter/.test(w)) return 'hinged_doors';
  if (/drawer/.test(w)) return 'drawers';
  if (/seat/.test(w)) return 'seat';
  return null;
}

export function parsePriceType(value: string): CataloguePriceType | null {
  const w = plainWords(value);
  if (['mrp', 'maximum retail price'].includes(w)) return 'mrp';
  if (['list', 'list price', 'dealer price', 'price list'].includes(w)) return 'list';
  if (['retailer advertised', 'retail', 'offer', 'sale price', 'selling price'].includes(w))
    return 'retailer_advertised';
  return null;
}

/** A GS1 barcode of 8, 12, 13 or 14 digits with a correct check digit. */
export function validGtin(value: string): boolean {
  if (!/^([0-9]{8}|[0-9]{12,14})$/.test(value)) return false;
  const digits = value.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

// ---------------------------------------------------------------------------------------------
// One row

/** The catalogue values of one row, with how each was read (for provenance). */
export interface IngestRowValues {
  brand: string;
  brand_slug: string;
  product_name: string;
  product_slug: string;
  category: string;
  styles: string[];
  description: string | null;
  maker_sku: string | null;
  variant_code: string;
  variant_label: string;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  gtin: string | null;
  front_access: FrontAccess;
  price: { paise: number; city: string; observed_on: string; type: CataloguePriceType } | null;
  image_urls: string[];
  /** How each stored field was read, keyed by the provenance field name. */
  how: Record<string, CatalogueFieldHow>;
  /** The sheet column and the text each stored field came from. */
  origin: Record<string, { column: string | null; raw: string | null }>;
}

export interface IngestRowContext {
  categories: readonly string[];
  cities: ReadonlySet<string>;
  /** Today in India, `YYYY-MM-DD`. */
  today: string;
  price_city?: string | null;
  price_observed_on?: string | null;
  max_images?: number;
}

const MIN_MM = 10;
const MAX_MM = 20_000;

/**
 * Turns one mapped row into catalogue values, or reports why it cannot be imported. `cells` holds
 * the text of each mapped column; `columns` the column names (for units in headers and for
 * provenance). Errors stop the row; warnings let it through for staff to check in review.
 */
export function normaliseIngestRow(
  cells: Partial<Record<CatalogueIngestField, string>>,
  columns: CatalogueIngestMapping,
  ctx: IngestRowContext,
): { values: IngestRowValues | null; messages: CatalogueIngestMessage[] } {
  const messages: CatalogueIngestMessage[] = [];
  const err = (field: string, code: CatalogueIngestMessageCode, message: string) =>
    messages.push({ field, code, severity: 'error', message });
  const warn = (field: string, code: CatalogueIngestMessageCode, message: string) =>
    messages.push({ field, code, severity: 'warning', message });
  const cell = (f: CatalogueIngestField) => (cells[f] ?? '').trim();
  const how: Record<string, CatalogueFieldHow> = {};
  const origin: Record<string, { column: string | null; raw: string | null }> = {};
  const from = (field: string, f: CatalogueIngestField | null, h: CatalogueFieldHow) => {
    how[field] = h;
    origin[field] = {
      column: f ? (columns[f] ?? null) : null,
      raw: f ? cell(f).slice(0, 200) || null : null,
    };
  };

  for (const f of ['brand', 'product_name', 'variant_label', 'maker_sku'] as const)
    if (cell(f) && isFormulaCell(cell(f)))
      err(
        f,
        'FORMULA',
        'A cell may not start with =, +, - or @. Remove the sign and upload again.',
      );

  const brand = cell('brand');
  if (!brand) err('brand', 'REQUIRED', 'Add the brand.');
  else if (brand.length > 120) err('brand', 'TOO_LONG', 'A brand is at most 120 characters.');
  const brandSlug = slugify(brand);
  if (brand && !brandSlug) err('brand', 'REQUIRED', 'The brand needs letters or numbers.');
  from('brand', 'brand', 'as_written');

  const name = cell('product_name');
  if (!name) err('product_name', 'REQUIRED', 'Add the product name.');
  else if (name.length < 2 || name.length > 120)
    err('product_name', 'TOO_LONG', 'A product name is 2 to 120 characters.');
  const productSlug = slugify(name);
  if (name && !productSlug)
    err('product_name', 'REQUIRED', 'The product name needs letters or numbers.');
  from('product_name', 'product_name', 'as_written');

  // Category: as written, or guessed from the category cell or the name (always a warning).
  let category: string | null = null;
  const catCell = cell('category');
  if (catCell) {
    category = matchCategory(catCell, ctx.categories);
    if (category) from('category', 'category', 'parsed');
  }
  if (!category) {
    const guess = guessCategory(`${catCell} ${name}`, ctx.categories);
    if (guess) {
      category = guess;
      from('category', catCell ? 'category' : 'product_name', 'guessed');
      warn(
        'category',
        'CATEGORY_GUESSED',
        `Category read as "${guess.replace(/_/g, ' ')}" from the ${catCell ? 'category' : 'name'}; check it.`,
      );
    } else
      err(
        'category',
        'UNKNOWN_CATEGORY',
        'This category is not in the catalogue list. Use one of the furniture categories.',
      );
  }

  const styles: string[] = [];
  for (const raw of cell('styles').split(/[;,|]/)) {
    const s = slugify(raw.trim());
    if (raw.trim() && !s)
      warn('styles', 'STYLE_INVALID', `Style "${raw.trim().slice(0, 30)}" left out.`);
    else if (s && !styles.includes(s) && styles.length < 20) styles.push(s);
  }
  if (styles.length) from('styles', 'styles', 'parsed');

  let description: string | null = cell('description') || null;
  if (description && isFormulaCell(description)) {
    description = description.replace(/^[=+\-@\s]+/, '') || null;
    warn('description', 'FORMULA', 'A leading =, +, - or @ was removed from the description.');
  }
  if (description && description.length > 2000) {
    description = description.slice(0, 2000);
    warn('description', 'TOO_LONG', 'The description was cut to 2,000 characters.');
  }
  if (description) from('description', 'description', 'as_written');

  // Size: one combined cell, or three cells; the unit from the cell, header or unit column.
  const unitColumn = cell('size_unit') ? unitOf(cell('size_unit')) : null;
  let size: { w: number; d: number; h: number } | null = null;
  if (cell('dimensions')) {
    const hint = unitColumn ?? (columns.dimensions ? headerUnit(columns.dimensions) : null);
    const p = parseDimensions(cell('dimensions'), hint);
    if (!p)
      err(
        'dimensions',
        'SIZE_UNREADABLE',
        'Write the size as width x depth x height with a unit, for example 180 x 90 x 75 cm.',
      );
    else {
      size = { w: p.width_mm, d: p.depth_mm, h: p.height_mm };
      for (const f of ['width_mm', 'depth_mm', 'height_mm']) from(f, 'dimensions', 'parsed');
      if (!p.labelled)
        warn(
          'dimensions',
          'SIZE_ORDER_ASSUMED',
          'Read as width x depth x height; check the order in review.',
        );
      if (p.unit_assumed)
        warn('dimensions', 'UNIT_ASSUMED', 'No unit was given, so millimetres were assumed.');
    }
  } else if (cell('width') || cell('depth') || cell('height')) {
    const read: Partial<Record<'width' | 'depth' | 'height', number>> = {};
    let assumed = false;
    for (const f of ['width', 'depth', 'height'] as const) {
      if (!cell(f)) {
        err(f, 'SIZE_MISSING', `Add the ${f}.`);
        continue;
      }
      const hint = unitColumn ?? (columns[f] ? headerUnit(columns[f]) : null);
      const p = parseLength(cell(f), hint);
      if (!p) err(f, 'SIZE_UNREADABLE', `Write the ${f} with a unit, for example 90 cm.`);
      else {
        read[f] = p.mm;
        assumed ||= p.unit_assumed;
        from(`${f}_mm`, f, 'parsed');
      }
    }
    if (read.width && read.depth && read.height)
      size = { w: read.width, d: read.depth, h: read.height };
    if (assumed) warn('width', 'UNIT_ASSUMED', 'No unit was given, so millimetres were assumed.');
  } else err('dimensions', 'SIZE_MISSING', 'Add the size (width, depth and height).');
  if (size)
    for (const [k, v] of [
      ['width', size.w],
      ['depth', size.d],
      ['height', size.h],
    ] as const)
      if (v < MIN_MM || v > MAX_MM) {
        err(k, 'SIZE_RANGE', `The ${k} reads ${v} mm; a size is between 10 and 20,000 mm.`);
        size = null;
        break;
      }

  const sku = cell('maker_sku') || null;
  if (sku && sku.length > 60)
    err('maker_sku', 'TOO_LONG', "A maker's code is at most 60 characters.");
  if (sku) from('maker_sku', 'maker_sku', 'as_written');

  let gtin: string | null = null;
  if (cell('gtin')) {
    const g = cell('gtin').replace(/[\s-]/g, '');
    if (!validGtin(g))
      err('gtin', 'GTIN_INVALID', 'This barcode is not a valid 8, 12, 13 or 14 digit GTIN.');
    else {
      gtin = g;
      from('gtin', 'gtin', 'as_written');
    }
  }

  let front: FrontAccess = 'none';
  const fa = cell('front_access') ? parseFrontAccess(cell('front_access')) : null;
  if (fa) {
    front = fa;
    from('front_access', 'front_access', 'parsed');
  } else {
    from('front_access', null, 'default');
    if (cell('front_access'))
      warn('front_access', 'FRONT_ACCESS_DEFAULT', 'Front access not understood; set to none.');
  }

  // Price: needs its city and date (from the row or the import); otherwise it is left out.
  let price: IngestRowValues['price'] = null;
  if (cell('price')) {
    const p = parsePricePaise(cell('price'));
    if ('error' in p) {
      if (p.error === 'currency')
        warn('price', 'PRICE_CURRENCY', 'Only rupee prices are kept; this price was left out.');
      else warn('price', 'PRICE_UNREADABLE', 'The price could not be read; it was left out.');
    } else if (p.paise > 10_000_000_000)
      warn('price', 'PRICE_UNREADABLE', 'The price is too large; it was left out.');
    else {
      const city = (cell('price_city') ? slugify(cell('price_city')) : '') || ctx.price_city || '';
      const dateText = cell('price_date');
      const day = dateText ? parseSheetDate(dateText) : (ctx.price_observed_on ?? null);
      const typeText = cell('price_type');
      const type = typeText ? parsePriceType(typeText) : null;
      if (!city || !day)
        warn(
          'price',
          'PRICE_SOURCE_MISSING',
          'A price needs its city and the date it holds for; it was left out.',
        );
      else if (!ctx.cities.has(city))
        warn(
          'price_city',
          'PRICE_UNKNOWN_CITY',
          'This city is not in the accepted list; the price was left out.',
        );
      else if (day > ctx.today)
        warn(
          'price_date',
          'PRICE_FUTURE_DATE',
          'A price date cannot be in the future; it was left out.',
        );
      else {
        if (!type)
          warn(
            'price_type',
            'PRICE_TYPE_DEFAULT',
            'Price type not given; recorded as a list price.',
          );
        price = { paise: p.paise, city, observed_on: day, type: type ?? 'list' };
        from('price', 'price', 'parsed');
      }
    }
  }

  const max = ctx.max_images ?? 5;
  const imageUrls: string[] = [];
  for (const raw of cell('image_urls')
    .split(/[\s,;|]+/)
    .filter(Boolean)) {
    let ok = false;
    try {
      const u = new URL(raw);
      ok = u.protocol === 'https:' && !u.username && !u.password && raw.length <= 500;
    } catch {
      ok = false;
    }
    if (!ok) {
      warn(
        'image_urls',
        'IMAGE_URL_INVALID',
        `Photo address left out (https only): ${raw.slice(0, 60)}`,
      );
      continue;
    }
    if (imageUrls.length >= max) {
      warn('image_urls', 'IMAGE_LIMIT', `Only the first ${max} photo addresses of a row are kept.`);
      break;
    }
    if (!imageUrls.includes(raw)) imageUrls.push(raw);
  }

  if (messages.some((m) => m.severity === 'error') || !size || !category)
    return { values: null, messages };

  const code = sku ?? `${size.w}x${size.d}x${size.h}`;
  const labelCell = cell('variant_label');
  const label = (labelCell || `${name}, ${size.w} x ${size.d} x ${size.h} mm`).slice(0, 120);
  from('variant_label', labelCell ? 'variant_label' : null, labelCell ? 'as_written' : 'generated');
  return {
    values: {
      brand,
      brand_slug: brandSlug,
      product_name: name,
      product_slug: productSlug,
      category,
      styles,
      description,
      maker_sku: sku,
      variant_code: code.slice(0, 60),
      variant_label: label,
      width_mm: size.w,
      depth_mm: size.d,
      height_mm: size.h,
      gtin,
      front_access: front,
      price,
      image_urls: imageUrls,
      how,
      origin,
    },
    messages,
  };
}
