import { keys, type Storage, type Variant } from '@tatva/storage';
import type { Sql } from 'postgres';

export const FILE_PURGE_JOB = 'j15-file-purge';

/**
 * J-15 (07 §3.6.1 retention, 08 §2.7): uploads never completed are removed after 24 hours, and
 * soft-deleted files lose their objects and rows. Objects go first, so a crash leaves a row that
 * the next run retries, never an orphaned object without a row.
 */
export async function runFilePurge(
  sql: Sql,
  storage: Storage,
  batch = 200,
): Promise<{ abandoned: number; deleted: number }> {
  const rows = await sql<{ id: string; storage_key: string; deleted: boolean }[]>`
    SELECT id, storage_key, deleted_at IS NOT NULL AS deleted
    FROM files
    WHERE deleted_at IS NOT NULL
       OR (upload_completed_at IS NULL AND created_at < now() - interval '24 hours')
    ORDER BY created_at
    LIMIT ${batch}`;
  let abandoned = 0;
  let deleted = 0;
  for (const row of rows) {
    const variantKeys = (['original', 'display', 'thumb'] as Variant[]).map((v) =>
      keys.variant(row.id, v),
    );
    for (const key of new Set([keys.incoming(row.id), row.storage_key, ...variantKeys])) {
      await storage.remove(key);
      await storage.remove(key, 'media');
    }
    // A file still referenced (cover) loses the reference first (FK ON DELETE SET NULL).
    await sql`DELETE FROM files WHERE id = ${row.id}`;
    if (row.deleted) deleted += 1;
    else abandoned += 1;
  }
  return { abandoned, deleted };
}
