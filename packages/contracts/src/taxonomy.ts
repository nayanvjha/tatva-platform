import { z } from './zod';

/** GET /taxonomy/categories item (08 §2.4). `target_count` is never public (REQ-TAX-006). */
export const Category = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    sort_order: z.number().int(),
    requires_registration: z.literal('coa').nullable(),
    version: z.number().int(),
  })
  .strict();
export type Category = z.infer<typeof Category>;

export const CategoryList = z.object({ data: z.array(Category) }).strict();
export type CategoryList = z.infer<typeof CategoryList>;

export const Service = z
  .object({
    id: z.uuid(),
    category_id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    sort_order: z.number().int(),
  })
  .strict();
export type Service = z.infer<typeof Service>;

export const ServiceList = z.object({ data: z.array(Service) }).strict();
export type ServiceList = z.infer<typeof ServiceList>;

export const Locality = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    zone: z.string().nullable(),
    sort_order: z.number().int(),
  })
  .strict();
export type Locality = z.infer<typeof Locality>;

export const LocalityList = z.object({ data: z.array(Locality) }).strict();
export type LocalityList = z.infer<typeof LocalityList>;

export const LocationsQuery = z.object({ city: z.literal('gurugram').optional() }).strict();
export type LocationsQuery = z.infer<typeof LocationsQuery>;

/** MB-2 controlled vocabulary (21/04 section 5): kinds of `tags`. Styles live in `styles` (MB-4). */
export const TagKind = z.enum([
  'material',
  'colour_family',
  'furniture',
  'lighting',
  'feature',
  'theme',
]);
export type TagKind = z.infer<typeof TagKind>;

/** GET /taxonomy/tags item: active tags of the current vocabulary version only. */
export const Tag = z
  .object({
    id: z.uuid(),
    kind: TagKind,
    slug: z.string(),
    name: z.string(),
    sort_order: z.number().int(),
    /** colour_family: `{ lab_centroid: [L, a, b], hex_examples: string[] }`; others `{}`. */
    meta: z.record(z.string(), z.unknown()),
  })
  .strict();
export type Tag = z.infer<typeof Tag>;

/** GET /taxonomy/tags (MB-2): the published vocabulary version and its active tags. */
export const TagList = z.object({ version: z.number().int(), tags: z.array(Tag) }).strict();
export type TagList = z.infer<typeof TagList>;
