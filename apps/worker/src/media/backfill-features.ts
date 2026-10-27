import type { schema } from '@tatva/db';
import { keys, type Storage } from '@tatva/storage';
import type { Logger } from 'pino';
import type { Sql } from 'postgres';
import sharp from 'sharp';
import {
  DERIVATIVES,
  encodeDerivative,
  MAX_INPUT_PIXELS,
  type EncodedDerivative,
} from './derivatives';
import { computeFeatures } from './features';
import { readMediaFeatures } from './media-settings';
import { upsertFeatures } from './process-file';

/**
 * J-33 features backfill (MB-2, AM-021; 21/04 section 4): files processed before MB-2, or whose
 * feature step failed, get the missing WebP rungs, the thumbhash, the pHash and the colours. Each
 * run walks the backlog in `created_at, id` order with a cursor, so an unreadable file is counted
 * and passed over instead of blocking the run. Idempotent (a complete file is never selected) and
 * resumable (a crash leaves the rest for the next hourly run). Paced to
 * `media.features.backfill_per_minute`; does nothing while `media.features.enabled` is false.
 */
export const FEATURES_BACKFILL_JOB = 'media-features-backfill';

/** The `original` derivative is at most 50 megapixels of JPEG (as the crop render reads it). */
const MAX_READ_BYTES = 80_000_000;

interface Row {
  id: string;
  created_at: Date;
  variants: schema.FileVariants;
  needs_features: boolean;
}

export interface BackfillDeps {
  sql: Sql;
  storage: Storage;
  log: Pick<Logger, 'info' | 'warn'>;
  /** Injected so tests do not wait; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
}

export interface BackfillResult {
  files: number;
  filled: number;
  unreadable: number;
  disabled?: true;
}

export async function runFeaturesBackfill(deps: BackfillDeps): Promise<BackfillResult> {
  const { sql, storage, log } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const setting = await readMediaFeatures(sql);
  if (!setting.enabled) return { files: 0, filled: 0, unreadable: 0, disabled: true };
  const gapMs = Math.ceil(60_000 / setting.backfill_per_minute);

  let files = 0;
  let filled = 0;
  let unreadable = 0;
  let cursor: { at: Date; id: string } | null = null;
  while (files < setting.backfill_batch) {
    const after: { at: Date; id: string } | null = cursor;
    const rows: Row[] = await sql<Row[]>`
      SELECT f.id, f.created_at, f.variants,
             (f.placeholder_hash IS NULL OR f.phash IS NULL
              OR NOT EXISTS (SELECT 1 FROM file_features ff WHERE ff.file_id = f.id)) AS needs_features
        FROM files f
       WHERE f.deleted_at IS NULL AND f.scan_status = 'clean' AND f.purpose <> 'data_export'
         AND f.variants ? 'original'
         AND (f.placeholder_hash IS NULL OR f.phash IS NULL
              OR NOT f.variants ? 'w400' OR NOT f.variants ? 'w800'
              OR NOT EXISTS (SELECT 1 FROM file_features ff WHERE ff.file_id = f.id))
         ${after ? sql`AND (f.created_at, f.id) > (${after.at}, ${after.id})` : sql``}
       ORDER BY f.created_at, f.id
       LIMIT ${Math.min(50, setting.backfill_batch - files)}`;
    if (rows.length === 0) break;
    for (const row of rows) {
      cursor = { at: row.created_at, id: row.id };
      files += 1;
      try {
        await fillOne(sql, storage, row);
        filled += 1;
      } catch (err) {
        unreadable += 1;
        log.warn(
          { fileId: row.id, error: err instanceof Error ? err.name : 'unknown' },
          'features backfill skipped a file',
        );
      }
      await sleep(gapMs);
    }
  }
  return { files, filled, unreadable };
}

async function fillOne(sql: Sql, storage: Storage, row: Row): Promise<void> {
  const original = await storage.read(row.variants.original!, MAX_READ_BYTES);
  const { data, info } = await sharp(original, {
    failOn: 'error',
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const fromRaw = () =>
    sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });

  const patch: schema.FileVariants = {};
  const meta: Record<string, { w: number; h: number; bytes: number }> = {};
  const written: Partial<Record<'w800' | 'w400', EncodedDerivative>> = {};
  for (const name of ['w800', 'w400'] as const) {
    if (row.variants[name]) continue;
    const enc = await encodeDerivative(fromRaw, DERIVATIVES[name]);
    const key = keys.variant(row.id, name);
    await storage.write(key, enc.bytes, 'image/webp');
    patch[name] = key;
    meta[name] = { w: enc.width, h: enc.height, bytes: enc.bytes.length };
    written[name] = enc;
  }

  let features = null;
  if (row.needs_features) {
    const w400 = written.w400?.bytes ?? (await storage.read(row.variants.w400!, MAX_READ_BYTES));
    // pHash on the stored display, as J-12 does, so the two paths agree for the same picture.
    const display = row.variants.display
      ? await storage.read(row.variants.display, MAX_READ_BYTES)
      : (await encodeDerivative(fromRaw, DERIVATIVES.display)).bytes;
    features = await computeFeatures({ display, w400 });
  }

  await sql.begin(async (tx) => {
    await tx`
      UPDATE files
         SET variants = variants || ${JSON.stringify(patch)}::jsonb,
             variants_meta = variants_meta || ${JSON.stringify(meta)}::jsonb,
             placeholder_hash = coalesce(${features?.placeholderHash ?? null}, placeholder_hash),
             phash = coalesce(${features ? features.phash.toString() : null}::bigint, phash)
       WHERE id = ${row.id}`;
    if (features) await upsertFeatures(tx, row.id, features);
  });
}
