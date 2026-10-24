import { sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';

/**
 * A system line in every open conversation of a professional whose verification changed
 * (ENQUIRY-008, MVP-D-056, D-P9-06, D-P9-23): `professional_unavailable` on revoke,
 * `professional_available` on reinstate. Conversations continue either way; new enquiries are
 * refused while the profile is not public. Returns how many conversations got the line.
 */
export async function professionalStandingLine(
  tx: Tx,
  professionalId: string,
  type: 'professional_unavailable' | 'professional_available',
): Promise<number> {
  const rows = await tx.execute(sql`
    INSERT INTO messages (conversation_id, kind, system_event, created_at)
    SELECT c.id, 'system', ${JSON.stringify({ type })}::jsonb, clock_timestamp()
      FROM conversations c
     WHERE c.professional_id = ${professionalId} AND c.status IN ('new', 'active')
    RETURNING conversation_id`);
  return rows.length;
}
