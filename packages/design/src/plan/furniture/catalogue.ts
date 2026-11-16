import type {
  CatalogueProduct,
  CatalogueVariant,
  FrontAccess,
  PlanFurniture,
  PlanFurnitureCategory,
} from '@tatva/contracts';

/**
 * DS-035 run by BF-092 (D-BF-0921, REVIEW): catalogue products and the person's own items on the
 * plan, through BF-090's one placement path. Nothing here places a piece: `placeFurniture` (the
 * longest free wall first) and the furniture commands do, so words, clicks and auto-furnish share
 * one path. This file only turns a catalogue variant into the size the engine places and the
 * record the plan stores.
 *
 * A verified product is a catalogue variant whose size the maker confirmed (DS-032
 * `manufacturer_confirmed`); its size source on the plan is `catalogue_listed`. A demo-only
 * variant is refused with a reason: it is not a real product. The server checks every
 * `catalogue_listed` size again on save and stores `user` when the catalogue does not confirm it.
 */
export interface CatalogueFurnitureEntry {
  /** The catalogue variant id (DS-032), the id a tool call names. */
  catalogue_id: string;
  product_id: string;
  brand: string;
  product: string;
  variant_label: string;
  category: PlanFurnitureCategory;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
  front_access: FrontAccess;
  /** True for a maker-confirmed size; only these may be placed. */
  verified: boolean;
}

/** The person's own item (a size they typed). Photo or model uploads are not built. */
export interface OwnFurnitureInput {
  label: string;
  category: PlanFurnitureCategory;
  width_mm: number;
  depth_mm: number;
  height_mm: number;
}

/** Exact words of the BF-092 prompt's section 8. */
export const CATALOGUE_COPY = {
  product_line: '{brand} {product}, {w} x {d} x {h}',
  confirmed: 'Size confirmed by the maker',
  unknown: 'Tatva does not know that product. Choose it again from Real products.',
  demo_only:
    'That product has no size confirmed by the maker yet, so it is not offered as a real product.',
  own_size: 'Type a width, depth and height between 10 mm and 20,000 mm.',
  own_label: 'Give your item a name of up to 80 characters.',
} as const;

/** The plan's note on a verified size. */
export const CATALOGUE_SIZE_NOTE = CATALOGUE_COPY.confirmed;
/** The plan's note on an own item's size. */
export const OWN_SIZE_NOTE = 'Size typed by you';

/** One catalogue variant as the engine reads it. */
export function catalogueEntry(p: CatalogueProduct, v: CatalogueVariant): CatalogueFurnitureEntry {
  return {
    catalogue_id: v.id,
    product_id: p.id,
    brand: p.maker,
    product: p.name,
    variant_label: v.label,
    category: p.category,
    width_mm: v.width_mm,
    depth_mm: v.depth_mm,
    height_mm: v.height_mm,
    front_access: v.front_access,
    verified: v.size_provenance === 'manufacturer_confirmed',
  };
}

/** Every variant of a list of products, in list order. */
export function catalogueEntries(products: readonly CatalogueProduct[]): CatalogueFurnitureEntry[] {
  return products.flatMap((p) => p.variants.map((v) => catalogueEntry(p, v)));
}

/** "{brand} {product}", at most 80 characters (the plan's label limit). */
export function catalogueLabel(e: Pick<CatalogueFurnitureEntry, 'brand' | 'product'>): string {
  return `${e.brand} ${e.product}`.trim().slice(0, 80);
}

export type CatalogueResolution =
  | { ok: true; entry: CatalogueFurnitureEntry }
  | { ok: false; reason: 'unknown' | 'demo_only'; message: string };

/** A catalogue id to its verified variant, or a refusal with the reason (never a guess). */
export function resolveCatalogueId(
  entries: readonly CatalogueFurnitureEntry[] | undefined,
  id: string,
): CatalogueResolution {
  const entry = entries?.find((e) => e.catalogue_id === id);
  if (!entry) return { ok: false, reason: 'unknown', message: CATALOGUE_COPY.unknown };
  if (!entry.verified) return { ok: false, reason: 'demo_only', message: CATALOGUE_COPY.demo_only };
  return { ok: true, entry };
}

/** What `placeFurniture` needs from a catalogue entry. */
export function catalogueItem(e: CatalogueFurnitureEntry) {
  return { label: catalogueLabel(e), width_mm: e.width_mm, depth_mm: e.depth_mm };
}

/** A new placement record for a verified catalogue product. */
export function cataloguePiece(
  e: CatalogueFurnitureEntry,
  id: string,
  levelId: string,
  at: { x_mm: number; y_mm: number; rotation_deg: number },
): PlanFurniture {
  return {
    id,
    level_id: levelId,
    item: {
      kind: 'catalogue',
      ref: e.product_id,
      variant_ref: e.catalogue_id,
      label: catalogueLabel(e),
    },
    category: e.category,
    x_mm: Math.round(at.x_mm),
    y_mm: Math.round(at.y_mm),
    rotation_deg: at.rotation_deg,
    size: {
      width_mm: e.width_mm,
      depth_mm: e.depth_mm,
      height_mm: e.height_mm,
      source: 'catalogue_listed',
      note: CATALOGUE_SIZE_NOTE,
    },
    elevation_mm: 0,
    front_access: e.front_access,
    floor_layer: e.category === 'rug',
    layer_id: null,
    locked: false,
  };
}

const sizeOk = (n: number) => Number.isInteger(n) && n >= 10 && n <= 20_000;

/** Why an own item cannot be placed, or null. */
export function ownItemProblem(o: OwnFurnitureInput): string | null {
  const label = o.label.trim();
  if (label.length < 1 || label.length > 80) return CATALOGUE_COPY.own_label;
  if (![o.width_mm, o.depth_mm, o.height_mm].every(sizeOk)) return CATALOGUE_COPY.own_size;
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(o.category)) return CATALOGUE_COPY.own_label;
  return null;
}

/** A new placement record for the person's own item (size source `user`). */
export function ownPiece(
  o: OwnFurnitureInput,
  id: string,
  levelId: string,
  at: { x_mm: number; y_mm: number; rotation_deg: number },
): PlanFurniture {
  return {
    id,
    level_id: levelId,
    item: { kind: 'own', ref: 'own', variant_ref: null, label: o.label.trim().slice(0, 80) },
    category: o.category,
    x_mm: Math.round(at.x_mm),
    y_mm: Math.round(at.y_mm),
    rotation_deg: at.rotation_deg,
    size: {
      width_mm: o.width_mm,
      depth_mm: o.depth_mm,
      height_mm: o.height_mm,
      source: 'user',
      note: OWN_SIZE_NOTE,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: o.category === 'rug',
    layer_id: null,
    locked: false,
  };
}

/** "{brand} {product}, {w} x {d} x {h}" with the lengths in the caller's words. */
export function productLine(
  e: Pick<CatalogueFurnitureEntry, 'brand' | 'product' | 'width_mm' | 'depth_mm' | 'height_mm'>,
  length: (mm: number) => string,
): string {
  return CATALOGUE_COPY.product_line
    .replace('{brand}', e.brand)
    .replace('{product}', e.product)
    .replace('{w}', length(e.width_mm))
    .replace('{d}', length(e.depth_mm))
    .replace('{h}', length(e.height_mm));
}

/** A variant the catalogue confirms today, as the server reads it (DS-035 task 6). */
export interface VerifiedSize {
  width_mm: number;
  depth_mm: number;
  height_mm: number;
}

/** The note on a catalogue size the server could not confirm (stored as `user`). */
export const UNCONFIRMED_SIZE_NOTE = 'Not confirmed by the catalogue';

/**
 * DS-035 task 6 (BF-092, D-BF-0921): the server's trust step for furniture sizes. A
 * `catalogue_listed` size stays only on a catalogue piece whose variant the catalogue confirms
 * today with exactly that size; any other `catalogue_listed` size (a forged one, a retired or
 * paused product, a demo variant, an edited size) becomes `user` with a note. Pure; the plans
 * service passes the verified variants it read.
 */
export function trustCatalogueSizes<S extends { furniture: readonly PlanFurniture[] }>(
  scene: S,
  verified: ReadonlyMap<string, VerifiedSize>,
): S {
  let changed = false;
  const furniture = scene.furniture.map((f) => {
    if (f.size.source !== 'catalogue_listed') return f;
    const v =
      f.item.kind === 'catalogue' && f.item.variant_ref
        ? verified.get(f.item.variant_ref)
        : undefined;
    const same =
      v &&
      v.width_mm === f.size.width_mm &&
      v.depth_mm === f.size.depth_mm &&
      v.height_mm === f.size.height_mm;
    if (same) return f;
    changed = true;
    return { ...f, size: { ...f.size, source: 'user' as const, note: UNCONFIRMED_SIZE_NOTE } };
  });
  return changed ? { ...scene, furniture } : scene;
}

/** The catalogue variant ids a scene's `catalogue_listed` pieces name (for the server's read). */
export function catalogueVariantRefs(scene: { furniture: readonly PlanFurniture[] }): string[] {
  return [
    ...new Set(
      scene.furniture
        .filter((f) => f.size.source === 'catalogue_listed' && f.item.variant_ref)
        .map((f) => f.item.variant_ref!),
    ),
  ];
}
