import type { Sql } from 'postgres';
import { systemLibraryMove } from './library-moves';

/**
 * J-35 library expiry sweep (Track C Part 3, TC3.4; D-TC-50), hourly on the maintenance queue. A
 * published library asset whose own `expires_at`, or whose licence's, has passed moves to `expired`
 * and its Studio design is hidden in the same transaction, with the library event, a system audit
 * row and the server event. It runs whatever `features.licensed_content` says: an expired licence
 * must come down even while the external switch is off. One transaction per asset, so one failure
 * never holds the others; a second run finds nothing to do.
 */
export const LIBRARY_EXPIRY_JOB = 'library-expiry-sweep';

export interface LibraryExpiryResult {
  expired: number;
  failed: number;
}

export async function runLibraryExpirySweep(sql: Sql): Promise<LibraryExpiryResult> {
  const due = await sql<{ id: string }[]>`
    SELECT a.id FROM library_assets a
      LEFT JOIN content_licences l ON l.id = a.licence_id
     WHERE a.status = 'published'
       AND ((a.expires_at IS NOT NULL AND a.expires_at <= now())
            OR (l.expires_at IS NOT NULL AND l.expires_at <= now()))
     ORDER BY a.id`;
  let expired = 0;
  let failed = 0;
  for (const { id } of due) {
    try {
      const moved = await sql.begin(async (tx) => {
        // Re-checked under the lock: a staff move in between wins.
        const [still] = await tx<{ one: number }[]>`
          SELECT 1 AS one FROM library_assets a
            LEFT JOIN content_licences l ON l.id = a.licence_id
           WHERE a.id = ${id} AND a.status = 'published'
             AND ((a.expires_at IS NOT NULL AND a.expires_at <= now())
                  OR (l.expires_at IS NOT NULL AND l.expires_at <= now()))`;
        if (!still) return false;
        const result = await systemLibraryMove(
          tx,
          id,
          'expired',
          'The asset or its licence passed its expiry date (J-35)',
        );
        return result.ok;
      });
      if (moved) expired += 1;
    } catch {
      failed += 1;
    }
  }
  return { expired, failed };
}
