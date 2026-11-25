import { keys, type Storage, type Variant } from '@tatva/storage';
import type { Sql } from 'postgres';

export const FILE_PURGE_JOB = 'j15-file-purge';

/**
 * J-15 (07 §3.6.1 retention, 08 §2.7): uploads never completed are removed after 24 hours, and
 * soft-deleted files lose their objects and rows. Objects go first, so a crash leaves a row that
 * the next run retries, never an orphaned object without a row.
 *
 * P6 (D-P6-10): completed portfolio uploads never attached to a project are marked deleted after
 * 24 hours (the app was closed between upload and attach), and a file's crop derivatives
 * (D-P6-20) are removed with it. A file still referenced by a portfolio image is never purged.
 *
 * P7 (D-P7-07): completed verification photos that no document uses 24 hours after upload (the
 * "Finish later" draft lives on the phone for 24 hours) are marked deleted the same way. A
 * deleted file that a document still names is purged too; the document keeps its row and the
 * reference becomes null (ON DELETE SET NULL), which ADM-24 shows as no longer available.
 *
 * ARD 03A (D-ARD-04): before any object is removed, a file a saved room, redesign, version or
 * workspace row still owns (`ai_file_is_owned_by_project`) gets `deleted_at` cleared and is
 * skipped, with one log line of ids and the reason; its bytes are never removed. (The four saved
 * file FKs are RESTRICT since 0067, so a purge that got past this check would fail, not cascade.)
 */
export async function runFilePurge(
  sql: Sql,
  storage: Storage,
  batch = 200,
  log?: { warn: (o: object, m: string) => void },
): Promise<{ abandoned: number; deleted: number; unattached: number; kept: number }> {
  const unattached =
    (await markUnattachedPortfolio(sql, batch)) + (await markUnusedVerification(sql, batch));
  const rows = await sql<
    { id: string; storage_key: string; deleted: boolean; variants: Record<string, string> }[]
  >`
    SELECT id, storage_key, deleted_at IS NOT NULL AS deleted, variants
    FROM files
    WHERE (deleted_at IS NOT NULL
       OR (upload_completed_at IS NULL AND created_at < now() - interval '24 hours'))
      AND NOT EXISTS (SELECT 1 FROM portfolio_images pi WHERE pi.file_id = files.id)
    ORDER BY created_at
    LIMIT ${batch}`;
  let abandoned = 0;
  let deleted = 0;
  let kept = 0;
  for (const row of rows) {
    const [still] = await sql<{ owned: boolean }[]>`
      SELECT ai_file_is_owned_by_project(${row.id}) AS owned`;
    if (still?.owned) {
      await sql`UPDATE files SET deleted_at = NULL WHERE id = ${row.id}`;
      log?.warn({ fileId: row.id, reason: 'still_referenced' }, 'file purge skipped');
      kept += 1;
      continue;
    }
    // MB-2: the WebP tile rungs go with the file too.
    const variantKeys = (['original', 'display', 'thumb', 'w400', 'w800'] as Variant[]).map((v) =>
      keys.variant(row.id, v),
    );
    const cropKeys = [row.variants?.crop_display, row.variants?.crop_thumb].filter(
      (k): k is string => typeof k === 'string',
    );
    for (const key of new Set([
      keys.incoming(row.id),
      row.storage_key,
      ...variantKeys,
      ...cropKeys,
    ])) {
      await storage.remove(key);
      await storage.remove(key, 'media');
    }
    // G-10: a removed project asset (live ones keep the file through the guard above) still points
    // at the file with RESTRICT, so its row goes first.
    await sql`DELETE FROM project_assets WHERE file_id = ${row.id} AND deleted_at IS NOT NULL`;
    // G-13: removed canvas elements still point at their picture with RESTRICT too.
    await sql`DELETE FROM canvas_elements WHERE file_id = ${row.id} AND deleted_at IS NOT NULL`;
    // A file still referenced (cover) loses the reference first (FK ON DELETE SET NULL).
    await sql`DELETE FROM files WHERE id = ${row.id}`;
    if (row.deleted) deleted += 1;
    else abandoned += 1;
  }
  return { abandoned, deleted, unattached, kept };
}

/**
 * Marks completed portfolio uploads older than 24 hours that no image uses as deleted. The rows
 * are locked first and re-checked in a later statement, so an attach that held the file row
 * (`FOR SHARE`) is seen, and an attach that comes after sees `deleted_at` and is refused.
 */
async function markUnattachedPortfolio(sql: Sql, batch: number): Promise<number> {
  return sql.begin(async (tx) => {
    const candidates = await tx<{ id: string }[]>`
      SELECT id FROM files
      WHERE purpose = 'portfolio' AND deleted_at IS NULL AND upload_completed_at IS NOT NULL
        AND created_at < now() - interval '24 hours'
        AND NOT EXISTS (SELECT 1 FROM portfolio_images pi WHERE pi.file_id = files.id)
      ORDER BY created_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED`;
    if (candidates.length === 0) return 0;
    const marked = await tx`
      UPDATE files SET deleted_at = now()
      WHERE id IN ${tx(candidates.map((c) => c.id))}
        AND NOT EXISTS (SELECT 1 FROM portfolio_images pi WHERE pi.file_id = files.id)`;
    return marked.count;
  });
}

/** Completed verification uploads older than 24 hours that no document (front or back) uses. */
async function markUnusedVerification(sql: Sql, batch: number): Promise<number> {
  return sql.begin(async (tx) => {
    const candidates = await tx<{ id: string }[]>`
      SELECT id FROM files
      WHERE purpose = 'verification' AND deleted_at IS NULL AND upload_completed_at IS NOT NULL
        AND created_at < now() - interval '24 hours'
        AND NOT EXISTS (SELECT 1 FROM verification_documents d
                         WHERE d.file_id = files.id OR d.back_file_id = files.id)
      ORDER BY created_at
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED`;
    if (candidates.length === 0) return 0;
    const marked = await tx`
      UPDATE files SET deleted_at = now()
      WHERE id IN ${tx(candidates.map((c) => c.id))}
        AND NOT EXISTS (SELECT 1 FROM verification_documents d
                         WHERE d.file_id = files.id OR d.back_file_id = files.id)`;
    return marked.count;
  });
}
