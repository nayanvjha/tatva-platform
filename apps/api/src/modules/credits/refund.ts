import { sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';

/**
 * G-24 gap: a staff takedown refunds the credits of a run the member can no longer use. When the
 * last visible output of a charged run is removed, the run's `credits_charged` go back to the
 * member in the same transaction as the takedown: one `refund` ledger row (`refund:{runId}`, so a
 * repeated takedown or a second output of the same run writes one row) and the balance. A run with
 * another output still visible is not refunded: the member still has a picture from it. A later
 * restore keeps the refund (the member is never charged twice by a staff mistake).
 */
export async function refundRunAfterTakedown(
  tx: Tx,
  outputId: string,
): Promise<{ runId: string; userId: string; amount: number } | null> {
  const runs = (await tx.execute(sql`
    SELECT r.id, r.user_id, r.capability::text AS capability, coalesce(r.credits_charged, 0)::int AS charged,
           count(o2.id) FILTER (WHERE o2.file_id IS NOT NULL
                                  AND coalesce(f2.moderation_status::text, '') <> 'removed')::int AS visible
      FROM ai_run_outputs o
      JOIN ai_runs r ON r.id = o.run_id
      LEFT JOIN ai_run_outputs o2 ON o2.run_id = r.id
      LEFT JOIN files f2 ON f2.id = o2.file_id
     WHERE o.id = ${outputId}
     GROUP BY r.id`)) as unknown as {
    id: string;
    user_id: string;
    capability: string;
    charged: number;
    visible: number;
  }[];
  const run = runs[0];
  if (!run || run.charged <= 0 || run.visible > 0) return null;
  await tx.execute(
    sql`INSERT INTO credit_accounts (user_id) VALUES (${run.user_id}) ON CONFLICT (user_id) DO NOTHING`,
  );
  const acct = (await tx.execute(
    sql`SELECT balance FROM credit_accounts WHERE user_id = ${run.user_id} FOR UPDATE`,
  )) as unknown as { balance: number }[];
  const after = (acct[0]?.balance ?? 0) + run.charged;
  const written = (await tx.execute(sql`
    INSERT INTO credit_ledger (user_id, kind, amount, balance_after, capability, ai_run_id, reason, idempotency_key)
    VALUES (${run.user_id}, 'refund', ${run.charged}, ${after}, ${run.capability}::ai_capability, ${run.id},
            'Refunded: the picture was taken down', ${`refund:${run.id}`})
    ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`)) as unknown as {
    id: string;
  }[];
  if (!written.length) return null;
  await tx.execute(
    sql`UPDATE credit_accounts SET balance = ${after} WHERE user_id = ${run.user_id}`,
  );
  return { runId: run.id, userId: run.user_id, amount: run.charged };
}
