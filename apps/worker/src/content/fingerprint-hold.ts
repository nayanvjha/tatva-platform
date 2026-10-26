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
  reasons: ('removed_fingerprint' | 'rights_incomplete')[];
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
