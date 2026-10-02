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
