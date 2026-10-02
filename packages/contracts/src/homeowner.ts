import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

export const HomeStage = z.enum([
  'planning',
  'under_construction',
  'furnishing',
  'renovating',
  'living',
]);
export const HomeType = z.enum(['apartment', 'independent_house', 'villa', 'plot', 'office']);

/** 08 §2.2 `GET /me/homeowner-profile`. A missing row reads as all nulls. */
export const HomeownerProfile = z
  .object({
    locality: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }).strict().nullable(),
    interest_category_ids: z.array(z.uuid()),
    stage: HomeStage.nullable(),
    home_type: HomeType.nullable(),
    budget_band: z.string().nullable(),
    onboarded_at: isoInstant.nullable(),
    /** False while `homeowner.budget_bands` is empty (MVP-D-043); the app then asks for the locality only. */
    budget_bands_available: z.boolean(),
  })
  .strict();
export type HomeownerProfile = z.infer<typeof HomeownerProfile>;

/** 08 §2.2 `PATCH /me/homeowner-profile`: every field optional; null clears. No address field exists. */
export const UpdateHomeownerProfile = z
  .object({
    locality_id: z.uuid().nullable().optional(),
    interest_category_ids: z.array(z.uuid()).max(16).nullable().optional(),
    stage: HomeStage.nullable().optional(),
    home_type: HomeType.nullable().optional(),
    budget_band: z.string().min(1).max(40).nullable().optional(),
    mark_onboarded: z.literal(true).optional(),
  })
  .strict();
export type UpdateHomeownerProfile = z.infer<typeof UpdateHomeownerProfile>;
