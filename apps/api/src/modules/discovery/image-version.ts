import { createHash } from 'node:crypto';
import type { schema } from '@tatva/db';

/** Variants the public image routes serve (MB-2). `original` is never public. */
export const PUBLIC_VARIANTS = ['display', 'thumb', 'w400', 'w800'] as const;
export type PublicVariant = (typeof PUBLIC_VARIANTS)[number];

export const isPublicVariant = (v: string): v is PublicVariant =>
  (PUBLIC_VARIANTS as readonly string[]).includes(v);

/**
 * The derivative actually served for a requested variant: a saved crop wins for `display` and
 * `thumb` (D-P6-20); the WebP rungs have no crop form yet (MB-2 follow-up), so they serve the
 * whole photo.
 */
export function servedVariant(
  variants: schema.FileVariants,
  variant: PublicVariant,
): keyof schema.FileVariants {
  if (variant === 'display' && variants.crop_display) return 'crop_display';
  if (variant === 'thumb' && variants.crop_thumb) return 'crop_thumb';
  return variant;
}

/**
 * Content version segment of a public image address (MB-2, D-MB2-08): the first 8 hex characters
 * of SHA-256 over the served derivative's `variants_meta` entry and the row's `updated_at` in
 * epoch milliseconds. A re-encode, a new crop or any row change gives a new address, so a cached
 * copy is never wrong for long, and a stale address answers 404.
 */
export function publicImageVersion(
  meta: schema.DerivativeSize | undefined,
  updatedAtMs: number,
): string {
  return createHash('sha256')
    .update(`${JSON.stringify(meta ?? null)}|${updatedAtMs}`)
    .digest('hex')
    .slice(0, 8);
}

export const contentTypeOf = (variant: PublicVariant): string =>
  variant === 'w400' || variant === 'w800' ? 'image/webp' : 'image/jpeg';
