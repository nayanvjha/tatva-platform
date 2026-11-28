import { CatalogueCategory } from './catalogue';
import {
  CATALOGUE_CATEGORY_LABEL,
  CATALOGUE_ROOM_SHORTCUTS,
  CatalogueCard,
  CatalogueColour,
  CatalogueMaterial,
} from './catalogue-browse';
import type { RedesignBudget, RedesignKeep } from './room-redesign';
import { z } from './zod';

/**
 * EC-010 product-aware redesign (0.109.0, TATVA-DOCS/36 Prompt 010; spec EC-R-05b, EC-R-09, 12.5).
 * Before a redesign is made, Tatva picks real products from the catalogue for the room (the EC-006
 * member rule: approved, a source with a written permission in force, an active supplier, and at
 * least one photo under that permission). The person keeps, swaps or removes them. A chosen
 * product's own photo goes to the image model as a reference only when its permission also allows
 * the photo to be changed (`allow_transform`, D-EC-1002).
 *
 * After the design is made, every item carries one of four labels (spec 2.1, house rule 5):
 * - `exact`: the product's own photo was an input to this run (checked against the run's stored
 *   reference files, never against what was asked for);
 * - `similar`: a real product chosen by stored tags and sizes, not an input ("Looks similar, not
 *   the same item");
 * - `approximation`: no product on Tatva for that item, so the AI drew it ("Drawn by AI. Not a real
 *   product.");
 * - `concept`: a fitted, made-to-order item (kitchen units, vanities, pooja units) with no product.
 *
 * No price is shown to homeowners (D-EC-0601), so a design has no total: `priced_lines` is 0 and the
 * screen says how many lines have no price. No score is shown; reasons are stored facts only.
 */

const id = z.uuid();

/** A chosen product's photo plus the room photo stay within the worker's four images. */
export const REDESIGN_PRODUCTS_MAX = 3;
/** Products offered per category on the shortlist (EC-R-05b). */
export const REDESIGN_SHORTLIST_PER_CATEGORY = 4;
/** "Similar" products listed for an item that had no exact product (EC-R-09). */
export const REDESIGN_SIMILAR_PER_CATEGORY = 2;

/** The four product labels (spec 2.1). Stored values; the words are `MATCH_LABEL_TEXT`. */
export const ProductMatchLabel = z.enum(['exact', 'similar', 'approximation', 'concept']);
export type ProductMatchLabel = z.infer<typeof ProductMatchLabel>;

/** The only words a screen may use for the labels (spec 2.1). */
export const MATCH_LABEL_TEXT: Readonly<Record<ProductMatchLabel, string>> = {
  exact: 'Exact product',
  similar: 'Similar product',
  approximation: 'Tatva AI approximation',
  concept: 'Custom concept',
};

/** The line under each label (spec 2.1, "What the card must show"). */
export const MATCH_LABEL_NOTE: Readonly<Record<ProductMatchLabel, string>> = {
  exact: "This product's own photo was used to make the design.",
  similar: 'Looks similar, not the same item',
  approximation: 'Drawn by Tatva AI. Not a real product.',
  concept: 'Made to order. Ask a professional to make this.',
};

/** The rooms products are matched for: the products home's room shortcuts (EC-006). */
export const RedesignRoom = z.enum([
  'living',
  'bedroom',
  'dining',
  'kitchen',
  'study',
  'entrance',
  'bath',
]);
export type RedesignRoom = z.infer<typeof RedesignRoom>;

export const REDESIGN_ROOM_LABEL: Readonly<Record<RedesignRoom, string>> = Object.fromEntries(
  CATALOGUE_ROOM_SHORTCUTS.map((r) => [r.id, r.label]),
) as Record<RedesignRoom, string>;

/**
 * The room a reading's room type maps to (EC-008 room types). Balcony, utility and anything else
 * have no products on Tatva yet, so the person chooses a room or skips products.
 */
export const ROOM_TYPE_TO_REDESIGN_ROOM: Readonly<Record<string, RedesignRoom>> = {
  living: 'living',
  bedroom: 'bedroom',
  master_bedroom: 'bedroom',
  kids_bedroom: 'bedroom',
  kitchen: 'kitchen',
  dining: 'dining',
  bathroom: 'bath',
  study: 'study',
  pooja: 'entrance',
  foyer: 'entrance',
};

/** Fitted, made-to-order categories: changed only in a full makeover; with no product, a concept. */
export const FITTED_CATEGORIES: readonly CatalogueCategory[] = [
  'kitchen_base',
  'kitchen_wall',
  'vanity',
  'pooja_unit',
];

/** Soft furnishings in the catalogue: the only thing a light touch adds. */
export const SOFT_CATEGORIES: readonly CatalogueCategory[] = ['rug'];

/**
 * Which product categories a redesign may change (D-EC-1001): the room's categories, cut by "How
 * much change?" (a light touch, or keeping "My furniture", adds soft furnishings only; "Some new
 * pieces" adds loose furniture; a full makeover may change fitted units too).
 */
export function redesignCategories(
  room: RedesignRoom | null,
  budget: RedesignBudget | null,
  keep: readonly RedesignKeep[],
): CatalogueCategory[] {
  if (!room) return [];
  const all = [...(CATALOGUE_ROOM_SHORTCUTS.find((r) => r.id === room)?.categories ?? [])];
  if (budget === 'refresh' || keep.includes('existing_furniture'))
    return all.filter((c) => SOFT_CATEGORIES.includes(c));
  if (budget === 'makeover') return all;
  return all.filter((c) => !FITTED_CATEGORIES.includes(c));
}

/** One word for an item of each category, for the instruction to the image model. */
const ITEM_WORD: Readonly<Record<CatalogueCategory, string>> = {
  bed: 'bed',
  wardrobe: 'wardrobe',
  side_table: 'side table',
  desk: 'desk',
  chair: 'chair',
  dresser: 'dresser',
  bench: 'bench',
  sofa: 'sofa',
  coffee_table: 'coffee table',
  tv_unit: 'TV unit',
  rug: 'rug',
  other: 'piece of furniture',
  cot: 'cot',
  bookshelf: 'bookshelf',
  console_table: 'console table',
  dining_set: 'dining set',
  cabinet: 'cabinet',
  kitchen_base: 'kitchen base unit',
  kitchen_wall: 'kitchen wall unit',
  appliance: 'appliance',
  pooja_unit: 'pooja unit',
  shoe_rack: 'shoe rack',
  dining_table: 'dining table',
  dining_chair: 'dining chair',
  vanity: 'vanity',
};

/**
 * The sentence that tells the image model which reference images are products (D-EC-1003). Image 1
 * is the room; images 2 onward are the chosen products, in order. Category words only: never a
 * product name, brand or price, so nothing from a supplier's record reaches the model as text.
 */
export function redesignProductSentence(categories: readonly CatalogueCategory[]): string {
  if (categories.length === 0) return '';
  const items = categories.map((c, i) => `image ${i + 2} is a ${ITEM_WORD[c]}`);
  return (
    `The first image is the room. The next ${categories.length === 1 ? 'image is a photo' : `${categories.length} images are photos`} ` +
    `of real products the person chose: ${items.join(', ')}. Place each product in the room as it ` +
    'looks in its photo, keeping its shape, colour and material. Do not add its name or any logo.'
  );
}

/** Why a product was offered: stored facts only, never a score (D-EC-1004). */
export const RedesignMatchReason = z.enum(['style', 'colour', 'material', 'fits_width']);
export type RedesignMatchReason = z.infer<typeof RedesignMatchReason>;

export const REDESIGN_REASON_TEXT: Readonly<Record<RedesignMatchReason, string>> = {
  style: 'Matches the style',
  colour: 'Matches the colour',
  material: 'Matches the material',
  fits_width: 'Fits the width you gave',
};

const intParam = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/**
 * `GET /rooms/redesigns/shortlist` (EC-R-05b): products for a saved room before generating. The
 * room comes from the reading unless given. Colour and material rank; the width is a hard limit
 * (a product with no size within it is left out). No price band (D-EC-0601).
 */
export const RedesignShortlistQuery = z
  .object({
    set_id: id,
    room: RedesignRoom.optional(),
    style_id: id.optional(),
    budget: z.enum(['refresh', 'moderate', 'makeover']).optional(),
    keep_furniture: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    colour: CatalogueColour.optional(),
    material: CatalogueMaterial.optional(),
    max_width_mm: intParam(300, 20_000).optional(),
  })
  .strict();
export type RedesignShortlistQuery = z.infer<typeof RedesignShortlistQuery>;

export const RedesignShortlistProduct = z
  .object({
    card: CatalogueCard,
    reasons: z.array(RedesignMatchReason).max(4),
    /** Its photo's permission allows the photo to be changed, so the AI may use it (D-EC-1002). */
    usable_in_image: z.boolean(),
  })
  .strict();
export type RedesignShortlistProduct = z.infer<typeof RedesignShortlistProduct>;

export const RedesignShortlistCategory = z
  .object({
    category: CatalogueCategory,
    label: z.string(),
    products: z.array(RedesignShortlistProduct).max(REDESIGN_SHORTLIST_PER_CATEGORY),
    /** What the item will be when no product is chosen: drawn by AI, or a made-to-order concept. */
    without_product: z.enum(['approximation', 'concept']),
  })
  .strict();
export type RedesignShortlistCategory = z.infer<typeof RedesignShortlistCategory>;

export const RedesignShortlist = z
  .object({
    room: RedesignRoom.nullable(),
    /** True when the reading gave no room Tatva has products for: the person picks one. */
    room_needed: z.boolean(),
    categories: z.array(RedesignShortlistCategory),
    max_products: z.literal(REDESIGN_PRODUCTS_MAX),
    price_display: z.literal('not_shown'),
  })
  .strict();
export type RedesignShortlist = z.infer<typeof RedesignShortlist>;

/** The products chosen for a start or a revision: distinct, at most three (D-EC-1002). */
export const RedesignProductIds = z
  .array(id)
  .max(REDESIGN_PRODUCTS_MAX)
  .refine((a) => new Set(a).size === a.length, { message: 'duplicate' });

/** One line of "Products in this design" (EC-R-09). */
export const RedesignProductLine = z
  .object({
    label: ProductMatchLabel,
    category: CatalogueCategory,
    category_label: z.string(),
    /** A stored, visible catalogue record for `exact` and `similar`; never one for the others. */
    product: CatalogueCard.nullable(),
    note: z.string(),
  })
  .strict()
  .refine((l) => (l.label === 'exact' || l.label === 'similar') === (l.product !== null), {
    message: 'product_only_on_exact_or_similar',
  });
export type RedesignProductLine = z.infer<typeof RedesignProductLine>;

/** `GET /rooms/redesigns/{runId}/products` (EC-R-09). */
export const RedesignProducts = z
  .object({
    run_id: id,
    room: RedesignRoom.nullable(),
    lines: z.array(RedesignProductLine),
    /** Prices are not shown (D-EC-0601): no line is priced and there is no total. */
    priced_lines: z.literal(0),
    unpriced_lines: z.number().int().min(0),
    total: z.null(),
    price_display: z.literal('not_shown'),
    /** Chosen products whose record is no longer listed (permission ended, retired): not shown. */
    no_longer_listed: z.number().int().min(0),
  })
  .strict();
export type RedesignProducts = z.infer<typeof RedesignProducts>;

/** Plain words for a category on the redesign screens. */
export const redesignCategoryLabel = (c: CatalogueCategory): string => CATALOGUE_CATEGORY_LABEL[c];
