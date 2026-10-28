import { sql } from 'drizzle-orm';
import type { Tx } from '../database/transaction';

/** The consent purpose that lets a member's events be forwarded (seed 001, 13 §3.1). */
export const ANALYTICS_PURPOSE = 'analytics';

/**
 * Whether the member's latest consent row that names the analytics purpose gave it (P15 7.8,
 * D-P15-16). No such row, or a withdrawal, is no. Read inside the caller's transaction, so an
 * event written in the same transaction as the consent sees it.
 */
export async function analyticsConsented(
  runner: Pick<Tx, 'execute'>,
  userId: string,
): Promise<boolean> {
  const rows = (await runner.execute(sql`
    SELECT action::text AS action FROM consents
     WHERE user_id = ${userId} AND ${ANALYTICS_PURPOSE} = ANY(purposes)
     ORDER BY created_at DESC, id DESC LIMIT 1`)) as unknown as { action: string }[];
  return rows[0]?.action === 'given';
}
