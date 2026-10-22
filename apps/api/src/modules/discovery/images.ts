import type { PublicImage } from '@tatva/contracts';
import type { schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';

/**
 * Public image links (D-P8-20): a fresh 5-minute signed link to a derivative of a file the
 * caller has already checked is public (`imagePublicSql`, or the approved-cover rule). An image
 * with a saved crop is served at its crop (D-P6-20). Width and height come from
 * `files.variants_meta` (D-P8-23) and are null until the derivative's size is recorded.
 */
export interface PublicFile {
  id: string;
  variants: schema.FileVariants;
  variants_meta: schema.FileVariantsMeta;
}

export async function publicImage(
  storage: Storage,
  file: PublicFile,
  size: 'display' | 'thumb',
  alt: string,
): Promise<PublicImage | null> {
  const cropped = size === 'display' ? 'crop_display' : 'crop_thumb';
  const variant = file.variants[cropped] ? cropped : size;
  const key = file.variants[variant];
  if (!key) return null;
  const meta: schema.DerivativeSize | undefined = file.variants_meta[variant];
  const { url } = await storage.signedRead(key, 'image/jpeg');
  return { file_id: file.id, url, width: meta?.w ?? null, height: meta?.h ?? null, alt };
}
