import { EVENT_SCHEMA_VERSION, SERVER_EVENT_PROPS } from '@tatva/contracts';
import type { Sql, TransactionSql } from 'postgres';

/**
 * G-24 (D-G-10 default): the charge for a finished run, written by J-30 in the same transaction
 * that ends the run, so a run that stores nothing (failed, blocked, cancelled, every image held) is
 * never charged. The price is the one stored on the run when it was asked for (`credit_price`), so a
 * price change while it ran changes nothing. One charge per run (`charge:{runId}` is unique per
 * member), so a retried completion writes one row. The balance never goes below zero: the API held
 * the price when the run was created; if staff revoked credits since, the charge is capped at the
 * balance and the shortfall is left (recorded on the ledger row through `amount`).
 */
type Tx = Sql | TransactionSql<Record<string, unknown>>;

export async function chargeRun(
  t: Tx,
  run: { id: string; user_id: string; capability: string; credit_price: number | null },
): Promise<number> {
  const tx = t as Sql;
  const price = run.credit_price ?? 0;
  if (price <= 0) return 0;
  await tx`INSERT INTO credit_accounts (user_id) VALUES (${run.user_id}) ON CONFLICT (user_id) DO NOTHING`;
  const [acct] = await tx<{ balance: number }[]>`
    SELECT balance FROM credit_accounts WHERE user_id = ${run.user_id} FOR UPDATE`;
  const balance = acct?.balance ?? 0;
  const amount = Math.min(price, balance);
  if (amount <= 0) return 0;
  const written = await tx<{ id: string }[]>`
    INSERT INTO credit_ledger (user_id, kind, amount, balance_after, capability, ai_run_id, idempotency_key)
    VALUES (${run.user_id}, 'charge', ${-amount}, ${balance - amount}, ${run.capability}::ai_capability,
            ${run.id}, ${`charge:${run.id}`})
    ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`;
  if (!written.length) return 0;
  await tx`UPDATE credit_accounts SET balance = ${balance - amount} WHERE user_id = ${run.user_id}`;
  await tx`UPDATE ai_runs SET credits_charged = ${amount} WHERE id = ${run.id}`;
  // G-24 gap: the charge as a system event (ids and amount only), never forwarded.
  const props = SERVER_EVENT_PROPS.credits_charged.parse({
    run_id: run.id,
    capability: run.capability,
    amount,
  });
  await tx`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, entity_id,
                                  props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'credits_charged', ${EVENT_SCHEMA_VERSION.credits_charged}, 'server', 'system',
            ${run.user_id}, ${run.id}, ${JSON.stringify(props)}::jsonb, now(), 'never')`;
  return amount;
}
