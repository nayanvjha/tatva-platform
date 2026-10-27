import type { Sql } from 'postgres';
import { z } from 'zod';

/** `settings.media.features` (MB-2, seed 008); mirrors contracts `MediaFeaturesSetting`. */
export const MediaFeatures = z.object({
  enabled: z.boolean(),
  backfill_batch: z.number().int().min(1).max(1000),
  backfill_per_minute: z.number().int().min(1),
});
export type MediaFeatures = z.infer<typeof MediaFeatures>;

/** Without the row (a database seeded before MB-2) the new steps are on with the seed's values. */
const DEFAULT: MediaFeatures = { enabled: true, backfill_batch: 200, backfill_per_minute: 300 };

export async function readMediaFeatures(sql: Sql): Promise<MediaFeatures> {
  const [row] = await sql<
    { value: unknown }[]
  >`SELECT value FROM settings WHERE key = 'media.features'`;
  return row ? MediaFeatures.parse(row.value) : DEFAULT;
}

/** `settings.media.phash_hamming_max` (D-MB2-06); 8 bits when the row is absent. */
export async function readPhashThreshold(sql: Sql): Promise<number> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'media.phash_hamming_max'`;
  return row ? z.number().int().min(0).max(32).parse(row.value) : 8;
}
