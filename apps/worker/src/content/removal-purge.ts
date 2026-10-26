import { keys, type Storage, type Variant } from '@tatva/storage';
import type { Sql } from 'postgres';

/** The derivatives that can ever be served publicly; `original` stays private and is kept. */
const PUBLIC_VARIANTS: Variant[] = ['display', 'thumb', 'w400', 'w800'];

export interface RemovalPurgeResult {
  purged: number;
  skipped?: 'not_removed' | 'missing';
}

/**
 * MB-6 removal purge (prompt 07 section 5.5, `removal-purge` on the media queue). After staff
 * resolve a removal request as `removed`, the public derivatives of the file (display, thumb, the
 * WebP rungs and any crop) are deleted from both buckets and dropped from `files.variants`. The
 * original, the audit trail and the fingerprint record stay. Idempotent: a re-run finds nothing
 * left to delete. It acts only while the request is resolved as removed and the file is removed,
 * so a job left over from a reversed decision does nothing.
 *
 * Reversal (runbook): set the file back to `scan_status = 'pending'` with its `original` as
 * `storage_key` and enqueue J-12; it re-encodes every derivative from the original.
 */
export async function runRemovalPurge(
  sql: Sql,
  storage: Storage,
  data: { removalRequestId: string; fileId: string },
): Promise<RemovalPurgeResult> {
  const [row] = await sql<{ variants: Record<string, string> | null; removed: boolean }[]>`
    SELECT f.variants, (f.moderation_status = 'removed') AS removed
      FROM files f
      JOIN removal_requests r ON r.id = ${data.removalRequestId}
     WHERE f.id = ${data.fileId}
       AND r.status = 'resolved' AND r.resolution = 'removed'`;
  if (!row) return { purged: 0, skipped: 'missing' };
  if (!row.removed) return { purged: 0, skipped: 'not_removed' };
  const variantKeys = PUBLIC_VARIANTS.map((v) => keys.variant(data.fileId, v));
  const cropKeys = [row.variants?.crop_display, row.variants?.crop_thumb].filter(
    (k): k is string => typeof k === 'string',
  );
  let purged = 0;
  for (const key of new Set([...variantKeys, ...cropKeys])) {
    await storage.remove(key);
    await storage.remove(key, 'media');
    purged += 1;
  }
  await sql`
    UPDATE files
       SET variants = jsonb_strip_nulls(jsonb_build_object('original', variants->'original'))
     WHERE id = ${data.fileId} AND moderation_status = 'removed'`;
  return { purged };
}
