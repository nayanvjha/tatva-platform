import { rightsCompleteness, type RightsFields, type RightsSourceKind } from '@tatva/core';
import type { Sql, TransactionSql } from 'postgres';

/**
 * MB-6 holds applied by J-12 before a file can become usable (prompt 07 sections 5.4 and 5.5):
 * - a re-upload whose sha256, or pHash within `media.phash_hamming_max` bits, matches content
 *   removed after a removal request (`removed_fingerprints`);
 * - a licensed or Tatva-owned file whose rights record is incomplete (`rightsCompleteness`).
 * Either one turns the moderation verdict into `flagged`, so staff decide; nothing is deleted.
 */
export interface HoldCheck {
  hold: boolean;
  /** `too_small`: a library file below `library.min_long_edge` for its content kind (TC3.4). */
  reasons: ('removed_fingerprint' | 'rights_incomplete' | 'too_small')[];
  missing: string[];
}

export async function holdCheck(
  sql: Sql | TransactionSql,
  file: { sha256: string | null; source_kind: RightsSourceKind; rights: RightsFields | null },
  phash: bigint | null,
): Promise<HoldCheck> {
  const reasons: HoldCheck['reasons'] = [];
  const [match] = await sql<{ one: number }[]>`
    SELECT 1 AS one FROM removed_fingerprints rf
     WHERE (${file.sha256}::text IS NOT NULL AND rf.sha256 = ${file.sha256})
        OR (${phash === null ? null : phash.toString()}::bigint IS NOT NULL AND rf.phash IS NOT NULL
            AND bit_count((rf.phash # ${phash === null ? null : phash.toString()}::bigint)::bit(64))
                <= coalesce((SELECT (value #>> '{}')::int FROM settings WHERE key = 'media.phash_hamming_max'), 8))
     LIMIT 1`;
  if (match) reasons.push('removed_fingerprint');
  const { complete, missing } = rightsCompleteness(file.source_kind, file.rights);
  if (!complete) reasons.push('rights_incomplete');
  return { hold: reasons.length > 0, reasons, missing };
}

/**
 * TC3.4 (D-TC-54): a `library_asset` file whose long edge is below `library.min_long_edge` for its
 * asset's content kind (editorial uses the editorial value, every other kind the feed value; CP-18,
 * PROPOSED) is held with the reason `too_small`. A file with no asset is not judged here.
 */
export async function libraryTooSmall(
  sql: Sql | TransactionSql,
  fileId: string,
  width: number,
  height: number,
): Promise<{ tooSmall: boolean; need: number | null }> {
  const [row] = await sql<
    { content_kind: string; min_edge: { feed?: number; editorial?: number } | null }[]
  >`
    SELECT a.content_kind,
           (SELECT value FROM settings WHERE key = 'library.min_long_edge') AS min_edge
      FROM library_assets a WHERE a.file_id = ${fileId}`;
  if (!row) return { tooSmall: false, need: null };
  const need =
    row.content_kind === 'editorial'
      ? (row.min_edge?.editorial ?? 1600)
      : (row.min_edge?.feed ?? 1200);
  return { tooSmall: Math.max(width, height) < need, need };
}

/**
 * TC3.4 (D-TC-54): the duplicate comparison for a library file. Another live library or portfolio
 * file with the same sha256, or a pHash within `media.phash_hamming_max` bits, marks the asset
 * `quality.duplicate_of` (the approve move then refuses with `duplicate` until staff decide) and
 * writes one `library.duplicate_suspected` audit row. Removed content is already held by
 * `holdCheck`. Portfolio files are compared as before (`flagDuplicates`, same owner only).
 */
export async function libraryDuplicates(
  sql: Sql | TransactionSql,
  fileId: string,
  phash: bigint | null,
): Promise<string[]> {
  const ph = phash === null ? null : phash.toString();
  const matches = await sql<{ id: string }[]>`
    SELECT o.id FROM files o JOIN files f ON f.id = ${fileId}
     WHERE o.id <> f.id AND o.deleted_at IS NULL
       AND o.purpose IN ('library_asset', 'portfolio')
       AND ((f.sha256 IS NOT NULL AND o.sha256 = f.sha256)
            OR (${ph}::bigint IS NOT NULL AND o.phash IS NOT NULL
                AND bit_count((o.phash # ${ph}::bigint)::bit(64))
                    <= coalesce((SELECT (value #>> '{}')::int FROM settings
                                  WHERE key = 'media.phash_hamming_max'), 8)))
     ORDER BY o.created_at
     LIMIT 10`;
  if (matches.length === 0) return [];
  const ids = matches.map((m) => m.id);
  const [asset] = await sql<{ id: string }[]>`
    UPDATE library_assets
       SET quality = coalesce(quality, '{}'::jsonb) || ${JSON.stringify({ duplicate_of: ids[0] })}::jsonb
     WHERE file_id = ${fileId}
    RETURNING id`;
  await sql`
    INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
    VALUES ('system', 'library.duplicate_suspected', 'file', ${fileId},
            ${JSON.stringify({ matches: ids, asset_id: asset?.id ?? null })}::jsonb)`;
  return ids;
}

/**
 * TC3.5 (D-TC-53): a library file that matches removed content (the `removed_fingerprint` hold)
 * marks its asset `quality.duplicate_of = 'removed:{fingerprint id}'`, the form the import uses, so
 * the approve move refuses it until staff clear the mark. Returns the fingerprint id, or null.
 */
export async function libraryRemovedMatch(
  sql: Sql | TransactionSql,
  fileId: string,
  phash: bigint | null,
): Promise<string | null> {
  const ph = phash === null ? null : phash.toString();
  const [match] = await sql<{ id: string }[]>`
    SELECT rf.id FROM removed_fingerprints rf JOIN files f ON f.id = ${fileId}
     WHERE (f.sha256 IS NOT NULL AND rf.sha256 = f.sha256)
        OR (${ph}::bigint IS NOT NULL AND rf.phash IS NOT NULL
            AND bit_count((rf.phash # ${ph}::bigint)::bit(64))
                <= coalesce((SELECT (value #>> '{}')::int FROM settings
                              WHERE key = 'media.phash_hamming_max'), 8))
     ORDER BY (rf.sha256 = f.sha256) DESC, rf.created_at
     LIMIT 1`;
  if (!match) return null;
  await sql`
    UPDATE library_assets
       SET quality = coalesce(quality, '{}'::jsonb)
                     || ${JSON.stringify({ duplicate_of: `removed:${match.id}` })}::jsonb
     WHERE file_id = ${fileId}`;
  return match.id;
}
