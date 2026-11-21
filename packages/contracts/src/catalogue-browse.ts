import {
  CatalogueAvailability,
  CatalogueCategory,
  CatalogueDataState,
  CatalogueVariant,
} from './catalogue';
import { PublicImage } from './refs';
import { z } from './zod';

/**
 * EC-006 (0.108.0, TATVA-DOCS/36 Prompt 006): product browsing and search for homeowners (EC-P-01
 * to EC-P-05). Member shapes only, read through `GET /catalogue/categories`, `GET
 * /catalogue/browse` and `GET /catalogue/items/{id}`.
 *
 * - Only approved products from a source with a written permission in force (EC-004 rule) appear;
 *   retired (Discontinued) products are struck from every list. Tatva's demo templates (the room
 *   designer's sample shapes) are not products and never appear here (D-EC-0604).
 * - No price, rate or currency is in any shape here (D-BF-0920 stands; SD-12 decided B, D-EC-0601).
 *   `price_display` says so, so a screen can say "Price not shown on Tatva yet" honestly.
 * - Materials and colours are staff-entered tags from a fixed list (D-EC-0603). An untagged product
 *   is never guessed into a filter.
 * - "Similar" and "Related" rails are rule-based on stored tags and sizes (D-EC-0605). No score is
 *   shown or stored. Search by photo needs an image model and a vector index (D-VD-01, D-VD-02),
 *   which are not set up: `visual_search` is `not_set_up` and no screen pretends otherwise.
 */

const slug = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/);

/** D-EC-0603: the fixed material list (kept equal to migration 0061's check; a test compares). */
export const CatalogueMaterial = z.enum([
  'solid_wood',
  'engineered_wood',
  'plywood',
  'mdf',
  'laminate',
  'veneer',
  'cane_rattan',
  'bamboo',
  'metal',
  'glass',
  'marble',
  'stone',
  'ceramic',
  'fabric',
  'leather',
  'faux_leather',
  'jute',
  'cotton',
  'wool',
  'plastic',
]);
export type CatalogueMaterial = z.infer<typeof CatalogueMaterial>;

export const CATALOGUE_MATERIAL_LABEL: Readonly<Record<CatalogueMaterial, string>> = {
  solid_wood: 'Solid wood',
  engineered_wood: 'Engineered wood',
  plywood: 'Plywood',
  mdf: 'MDF',
  laminate: 'Laminate',
  veneer: 'Veneer',
  cane_rattan: 'Cane or rattan',
  bamboo: 'Bamboo',
  metal: 'Metal',
  glass: 'Glass',
  marble: 'Marble',
  stone: 'Stone',
  ceramic: 'Ceramic',
  fabric: 'Fabric',
  leather: 'Leather',
  faux_leather: 'Faux leather',
  jute: 'Jute',
  cotton: 'Cotton',
  wool: 'Wool',
  plastic: 'Plastic',
};

/** D-EC-0603: the fixed colour list (kept equal to migration 0061's check; a test compares). */
export const CatalogueColour = z.enum([
  'white',
  'off_white',
  'cream',
  'beige',
  'grey',
  'black',
  'brown',
  'natural_wood',
  'walnut',
  'teak',
  'red',
  'orange',
  'yellow',
  'green',
  'olive',
  'blue',
  'navy',
  'pink',
  'gold',
  'silver',
  'multicolour',
]);
export type CatalogueColour = z.infer<typeof CatalogueColour>;

export const CATALOGUE_COLOUR_LABEL: Readonly<Record<CatalogueColour, string>> = {
  white: 'White',
  off_white: 'Off-white',
  cream: 'Cream',
  beige: 'Beige',
  grey: 'Grey',
  black: 'Black',
  brown: 'Brown',
  natural_wood: 'Natural wood',
  walnut: 'Walnut',
  teak: 'Teak',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  olive: 'Olive',
  blue: 'Blue',
  navy: 'Navy',
  pink: 'Pink',
  gold: 'Gold',
  silver: 'Silver',
  multicolour: 'Multicolour',
};

/** Plain words for each category (homeowner screens). */
export const CATALOGUE_CATEGORY_LABEL: Readonly<Record<CatalogueCategory, string>> = {
  bed: 'Beds',
  wardrobe: 'Wardrobes',
  side_table: 'Side tables',
  desk: 'Desks',
  chair: 'Chairs',
  dresser: 'Dressers',
  bench: 'Benches',
  sofa: 'Sofas',
  coffee_table: 'Coffee tables',
  tv_unit: 'TV units',
  rug: 'Rugs',
  other: 'Other furniture',
  cot: 'Cots',
  bookshelf: 'Bookshelves',
  console_table: 'Console tables',
  dining_set: 'Dining sets',
  cabinet: 'Cabinets',
  kitchen_base: 'Kitchen base units',
  appliance: 'Appliances',
  pooja_unit: 'Pooja units',
  shoe_rack: 'Shoe racks',
  dining_table: 'Dining tables',
  dining_chair: 'Dining chairs',
  kitchen_wall: 'Kitchen wall units',
  vanity: 'Vanities',
};

/** Room shortcuts on the products home (EC-P-01): which categories each room opens. */
export const CATALOGUE_ROOM_SHORTCUTS: readonly {
  id: string;
  label: string;
  categories: readonly CatalogueCategory[];
}[] = [
  {
    id: 'living',
    label: 'Living room',
    categories: ['sofa', 'coffee_table', 'tv_unit', 'rug', 'console_table', 'bookshelf'],
  },
  {
    id: 'bedroom',
    label: 'Bedroom',
    categories: ['bed', 'wardrobe', 'side_table', 'dresser', 'cot'],
  },
  {
    id: 'dining',
    label: 'Dining',
    categories: ['dining_set', 'dining_table', 'dining_chair', 'cabinet'],
  },
  { id: 'kitchen', label: 'Kitchen', categories: ['kitchen_base', 'kitchen_wall', 'appliance'] },
  { id: 'study', label: 'Study', categories: ['desk', 'chair', 'bookshelf'] },
  {
    id: 'entrance',
    label: 'Entrance and pooja',
    categories: ['shoe_rack', 'bench', 'pooja_unit', 'console_table'],
  },
  { id: 'bath', label: 'Bathroom', categories: ['vanity'] },
];

/**
 * D-EC-0605: the categories that go with each other, for the "Goes well with" rail. A fixed table,
 * not a model; a category missing here has no related rail beyond its brand.
 */
export const CATALOGUE_PAIRS: Readonly<
  Partial<Record<CatalogueCategory, readonly CatalogueCategory[]>>
> = {
  bed: ['side_table', 'wardrobe', 'dresser', 'rug'],
  sofa: ['coffee_table', 'rug', 'tv_unit', 'console_table'],
  coffee_table: ['sofa', 'rug'],
  tv_unit: ['sofa', 'coffee_table'],
  dining_table: ['dining_chair', 'cabinet'],
  dining_chair: ['dining_table'],
  dining_set: ['cabinet', 'rug'],
  desk: ['chair', 'bookshelf'],
  chair: ['desk'],
  wardrobe: ['bed', 'dresser'],
  side_table: ['bed'],
  dresser: ['bed', 'wardrobe'],
  kitchen_base: ['kitchen_wall', 'appliance'],
  kitchen_wall: ['kitchen_base'],
  rug: ['sofa', 'bed', 'coffee_table'],
  console_table: ['shoe_rack', 'sofa'],
  shoe_rack: ['console_table', 'bench'],
  bench: ['shoe_rack'],
};

export const CATALOGUE_BROWSE_PAGE_SIZE = 24;

const intParam = (min: number, max: number) => z.coerce.number().int().min(min).max(max);

/** EC-006 sort: relevance needs a search text, otherwise it orders by name. No price sort (D-EC-0601). */
export const CatalogueBrowseSort = z.enum(['relevance', 'name', 'newest', 'width']);
export type CatalogueBrowseSort = z.infer<typeof CatalogueBrowseSort>;

/**
 * The browse and search query (EC-P-02, EC-P-03). `q` is text search (the `product_search` flag);
 * the rest are filters on stored facts. `in_city` keeps products a supplier says are available or
 * made to order there. `verified_only` keeps Verified products. No price band (D-EC-0601).
 */
export const CatalogueBrowseQuery = z
  .object({
    q: z.string().trim().min(2).max(80).optional(),
    category: CatalogueCategory.optional(),
    brand: slug.optional(),
    material: CatalogueMaterial.optional(),
    colour: CatalogueColour.optional(),
    style: slug.optional(),
    min_width_mm: intParam(10, 20_000).optional(),
    max_width_mm: intParam(10, 20_000).optional(),
    min_depth_mm: intParam(10, 20_000).optional(),
    max_depth_mm: intParam(10, 20_000).optional(),
    in_city: slug.optional(),
    verified_only: z
      .enum(['true', 'false'])
      .transform((v) => v === 'true')
      .optional(),
    sort: CatalogueBrowseSort.optional(),
    page: intParam(1, 500).optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.min_width_mm === undefined ||
      v.max_width_mm === undefined ||
      v.min_width_mm <= v.max_width_mm,
    {
      path: ['max_width_mm'],
      message: 'The largest width must not be below the smallest.',
    },
  )
  .refine(
    (v) =>
      v.min_depth_mm === undefined ||
      v.max_depth_mm === undefined ||
      v.min_depth_mm <= v.max_depth_mm,
    {
      path: ['max_depth_mm'],
      message: 'The largest depth must not be below the smallest.',
    },
  );
export type CatalogueBrowseQuery = z.infer<typeof CatalogueBrowseQuery>;

/** An image of a product as members see it: the photo and its credit line from the permission. */
export const CatalogueImage = z
  .object({
    image: PublicImage,
    /** The permission's credit line ("Photo: TEST supplier"), or null when none was asked for. */
    credit: z.string().max(300).nullable(),
  })
  .strict();
export type CatalogueImage = z.infer<typeof CatalogueImage>;

/** Size range across a product's active sizes, in millimetres (whole numbers from the record). */
export const CatalogueSizeRange = z
  .object({
    min_width_mm: z.number().int(),
    max_width_mm: z.number().int(),
    min_depth_mm: z.number().int(),
    max_depth_mm: z.number().int(),
    min_height_mm: z.number().int(),
    max_height_mm: z.number().int(),
  })
  .strict();
export type CatalogueSizeRange = z.infer<typeof CatalogueSizeRange>;

/** A product card in a list or rail (`ProductCard`). Never a price. */
export const CatalogueCard = z
  .object({
    id: z.uuid(),
    name: z.string(),
    brand: z.string(),
    brand_slug: slug,
    category: CatalogueCategory,
    styles: z.array(z.string()).max(20),
    materials: z.array(CatalogueMaterial).max(12),
    colours: z.array(CatalogueColour).max(12),
    cover: CatalogueImage.nullable(),
    data_state: CatalogueDataState,
    size: CatalogueSizeRange,
    size_count: z.number().int().min(1),
  })
  .strict();
export type CatalogueCard = z.infer<typeof CatalogueCard>;

export const CatalogueFacetValue = z
  .object({ value: z.string(), label: z.string(), count: z.number().int().min(0) })
  .strict();
export type CatalogueFacetValue = z.infer<typeof CatalogueFacetValue>;

/** Counts over the current results (all pages), so a filter never leads to an empty page. */
export const CatalogueFacets = z
  .object({
    brands: z.array(CatalogueFacetValue).max(100),
    materials: z.array(CatalogueFacetValue).max(30),
    colours: z.array(CatalogueFacetValue).max(30),
    styles: z.array(CatalogueFacetValue).max(50),
    categories: z.array(CatalogueFacetValue).max(40),
  })
  .strict();
export type CatalogueFacets = z.infer<typeof CatalogueFacets>;

/** D-EC-0601: prices are not shown to homeowners yet. */
export const CataloguePriceDisplay = z.literal('not_shown');
/** D-EC-0606: search by photo needs D-VD-01 and D-VD-02, which are not set up. */
export const CatalogueVisualSearch = z.enum(['not_set_up', 'on']);
export type CatalogueVisualSearch = z.infer<typeof CatalogueVisualSearch>;

export const CatalogueBrowseResult = z
  .object({
    data: z.array(CatalogueCard).max(CATALOGUE_BROWSE_PAGE_SIZE),
    page: z.number().int().min(1),
    total: z.number().int().min(0),
    sort: CatalogueBrowseSort,
    facets: CatalogueFacets,
    price_display: CataloguePriceDisplay,
  })
  .strict();
export type CatalogueBrowseResult = z.infer<typeof CatalogueBrowseResult>;

/** EC-P-01: the products home. Categories with no listed product are still listed, with 0. */
export const CatalogueCategoryList = z
  .object({
    categories: z
      .array(
        z
          .object({
            category: CatalogueCategory,
            label: z.string(),
            count: z.number().int().min(0),
          })
          .strict(),
      )
      .max(40),
    total: z.number().int().min(0),
    /** Whether text search is on (`product_search`). */
    text_search: z.boolean(),
    visual_search: CatalogueVisualSearch,
    price_display: CataloguePriceDisplay,
  })
  .strict();
export type CatalogueCategoryList = z.infer<typeof CatalogueCategoryList>;

/** The supplier as members see it: public columns only (never contact details, D-EC-0406). */
export const CatalogueItemSupplier = z
  .object({
    name: z.string(),
    city: slug.nullable(),
    verified_on: z.iso.date().nullable(),
    // EC-017 (0.113.0): the supplier's page on Tatva, their own page (only with permission,
    // D-EC-1706) and whether "Ask the supplier" is offered (an active member can answer, D-EC-1707).
    slug,
    public_url: z.string().nullable(),
    takes_enquiries: z.boolean(),
  })
  .strict();
export type CatalogueItemSupplier = z.infer<typeof CatalogueItemSupplier>;

/** EC-P-04: one product page with its gallery, sizes, availability, supplier and the two rails. */
export const CatalogueItemPage = z
  .object({
    card: CatalogueCard,
    description: z.string().max(2000).nullable(),
    gallery: z.array(CatalogueImage).max(20),
    variants: z.array(CatalogueVariant).min(1).max(40),
    availability: z.array(CatalogueAvailability).max(400),
    supplier: CatalogueItemSupplier.nullable(),
    /** Same category, ordered by shared style, material and colour tags, then by nearest width. */
    similar: z.array(CatalogueCard).max(8),
    /** "Goes well with": the paired categories (`CATALOGUE_PAIRS`), same brand first. */
    related: z.array(CatalogueCard).max(8),
    price_display: CataloguePriceDisplay,
  })
  .strict();
export type CatalogueItemPage = z.infer<typeof CatalogueItemPage>;
