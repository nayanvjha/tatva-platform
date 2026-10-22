import type { schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import sharp from 'sharp';

/**
 * Derivative size backfill (D-P8-23): files processed before migration 0009 have derivatives but
 * no `variants_meta`. Each run fills up to `batch` files, reading each stored derivative's header
 * with sharp; it is idempotent (only variants missing from `variants_meta` are read) and runs
 * hourly until nothing is left. A derivative that cannot be read is left out and logged by count.
 */
export const SIZES_BACKFILL_JOB = 'variants-meta-backfill';

const VARIANTS = ['original', 'display', 'thumb', 'crop_display', 'crop_thumb'] as const;
/** The `original` derivative is at most 50 megapixels of JPEG (as the crop render reads it). */
const MAX_READ_BYTES = 80_000_000;

export async function runSizesBackfill(
  sql: Sql,
  storage: Storage,
  batch = 200,
): Promise<{ files: number; filled: number; unreadable: number }> {
  const rows = await sql<
    { id: string; variants: schema.FileVariants; variants_meta: schema.FileVariantsMeta }[]
  >`
    SELECT id, variants, variants_meta FROM files
     WHERE deleted_at IS NULL AND scan_status = 'clean'
       AND EXISTS (SELECT 1 FROM jsonb_object_keys(variants) k
                    WHERE k <> 'crop_version' AND NOT variants_meta ? k)
     ORDER BY created_at
     LIMIT ${batch}`;
  let filled = 0;
  let unreadable = 0;
  for (const row of rows) {
    const patch: Record<string, { w: number; h: number; bytes: number }> = {};
    for (const variant of VARIANTS) {
      const key = row.variants[variant];
      if (!key || row.variants_meta[variant]) continue;
      try {
        const bytes = await storage.read(key, MAX_READ_BYTES);
        const meta = await sharp(bytes).metadata();
        if (!meta.width || !meta.height) throw new Error('no size');
        patch[variant] = { w: meta.width, h: meta.height, bytes: bytes.length };
      } catch {
        unreadable += 1;
      }
    }
    if (Object.keys(patch).length === 0) continue;
    await sql`UPDATE files SET variants_meta = variants_meta || ${JSON.stringify(patch)}::jsonb
               WHERE id = ${row.id}`;
    filled += Object.keys(patch).length;
  }
  return { files: rows.length, filled, unreadable };
}
