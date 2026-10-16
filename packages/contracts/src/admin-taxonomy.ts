import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const Slug = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug_format')
  .max(60);

/** 08 §4.8.1. `target_count` is null for support (12 §8.5 item 3). */
export const AdminCategory = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    status: z.enum(['draft', 'active', 'inactive']),
    requires_registration: z.literal('coa').nullable(),
    target_count: z.number().int().nullable(),
    version: z.number().int(),
    published_at: isoInstant.nullable(),
    sort_order: z.number().int(),
    services_count: z.number().int(),
    verified_count: z.number().int(),
    updated_at: isoInstant,
    affected: z
      .object({ primary_count: z.number().int(), additional_count: z.number().int() })
      .strict()
      .optional(),
  })
  .strict();
export type AdminCategory = z.infer<typeof AdminCategory>;

export const AdminCategoryList = z.object({ data: z.array(AdminCategory) }).strict();
export type AdminCategoryList = z.infer<typeof AdminCategoryList>;

export const AdminCategoriesQuery = z
  .object({ status: z.enum(['draft', 'active', 'inactive']).optional() })
  .strict();
export type AdminCategoriesQuery = z.infer<typeof AdminCategoriesQuery>;

export const CreateCategory = z
  .object({
    slug: Slug,
    name: z.string().min(2).max(60),
    description: z.string().max(300).optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    requires_registration: z.literal('coa').nullable().optional(),
    target_count: z.number().int().min(0).optional(),
  })
  .strict();
export type CreateCategory = z.infer<typeof CreateCategory>;

export const UpdateCategory = z
  .object({
    name: z.string().min(2).max(60).optional(),
    description: z.string().max(300).nullable().optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    requires_registration: z.literal('coa').nullable().optional(),
    target_count: z.number().int().min(0).nullable().optional(),
    status: z.enum(['inactive', 'active']).optional(),
    replacement_id: z.uuid().optional(),
    /**
     * The `updated_at` the editor loaded. When it no longer matches, the write is refused with
     * 409 `INVALID_STATE` and details `{ reason: 'changed', changed_by, changed_at }` (ADM-14
     * conflict on save). Optional: a write without it is not checked.
     */
    if_updated_at: isoInstant.optional(),
  })
  .strict()
  .refine(
    (v) => Object.keys(v).filter((k) => k !== 'if_updated_at').length > 0,
    'at_least_one_field',
  );
export type UpdateCategory = z.infer<typeof UpdateCategory>;

/** POST /admin/taxonomy/categories/{id}/publish. The same optional check as UpdateCategory. */
export const PublishCategory = z.object({ if_updated_at: isoInstant.optional() }).strict();
export type PublishCategory = z.infer<typeof PublishCategory>;

/** Details of a 409 `INVALID_STATE` when someone else saved the record first. */
export const ChangedSince = z
  .object({
    reason: z.literal('changed'),
    changed_by: z.string().nullable(),
    changed_at: isoInstant,
  })
  .strict();
export type ChangedSince = z.infer<typeof ChangedSince>;

/** 08 §4.8.5. */
export const AdminService = z
  .object({
    id: z.uuid(),
    category_id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    sort_order: z.number().int(),
    active: z.boolean(),
    professionals_count: z.number().int(),
  })
  .strict();
export type AdminService = z.infer<typeof AdminService>;

export const AdminServiceList = z.object({ data: z.array(AdminService) }).strict();
export type AdminServiceList = z.infer<typeof AdminServiceList>;

const BoolParam = z.enum(['true', 'false']).transform((v) => v === 'true');

export const AdminServicesQuery = z
  .object({ category_id: z.uuid().optional(), active: BoolParam.optional() })
  .strict();
export type AdminServicesQuery = z.infer<typeof AdminServicesQuery>;

export const CreateService = z
  .object({
    category_id: z.uuid(),
    slug: Slug,
    name: z.string().min(2).max(80),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    active: z.boolean().optional(),
  })
  .strict();
export type CreateService = z.infer<typeof CreateService>;

export const UpdateService = z
  .object({
    name: z.string().min(2).max(80).optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at_least_one_field');
export type UpdateService = z.infer<typeof UpdateService>;

/** 08 §4.8.8. City is always gurugram. */
export const AdminLocality = z
  .object({
    id: z.uuid(),
    city_slug: z.literal('gurugram'),
    slug: z.string(),
    name: z.string(),
    zone: z.string().nullable(),
    pincode: z.string().nullable(),
    sort_order: z.number().int(),
    active: z.boolean(),
    verified_professionals: z.number().int(),
  })
  .strict();
export type AdminLocality = z.infer<typeof AdminLocality>;

export const AdminLocalityList = z.object({ data: z.array(AdminLocality) }).strict();
export type AdminLocalityList = z.infer<typeof AdminLocalityList>;

export const AdminLocationsQuery = z.object({ active: BoolParam.optional() }).strict();
export type AdminLocationsQuery = z.infer<typeof AdminLocationsQuery>;

const Pincode = z.string().regex(/^[1-9][0-9]{5}$/, 'pincode_format');

export const CreateLocality = z
  .object({
    slug: Slug,
    name: z.string().min(2).max(80),
    zone: z.string().max(80).optional(),
    pincode: Pincode.optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();
export type CreateLocality = z.infer<typeof CreateLocality>;

export const UpdateLocality = z
  .object({
    name: z.string().min(2).max(80).optional(),
    zone: z.string().max(80).nullable().optional(),
    pincode: Pincode.nullable().optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'at_least_one_field');
export type UpdateLocality = z.infer<typeof UpdateLocality>;
