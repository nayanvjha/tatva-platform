import { z } from './zod';

/**
 * Small public references shared by discovery (P8) and messaging (P9): kept apart from both so
 * either can use them without an import cycle. Re-exported from `discovery.ts`.
 */

const id = z.uuid();

export const CategoryRef = z.object({ id, slug: z.string(), name: z.string() }).strict();
export type CategoryRef = z.infer<typeof CategoryRef>;
export const LocalityRef = z.object({ id, slug: z.string(), name: z.string() }).strict();
export type LocalityRef = z.infer<typeof LocalityRef>;
export const ServiceRef = z.object({ id, slug: z.string(), name: z.string() }).strict();
export type ServiceRef = z.infer<typeof ServiceRef>;

/**
 * A public image: a short-lived signed link in app payloads (D-P8-20), the checked redirect
 * route on the web (D-P8-21) built from `file_id` (D-P8-114). Width and height come from
 * `files.variants_meta` (D-P8-23) and are null only for a derivative written before the backfill.
 */
export const PublicImage = z
  .object({
    file_id: id,
    url: z.string().min(1),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    alt: z.string(),
  })
  .strict();
export type PublicImage = z.infer<typeof PublicImage>;
