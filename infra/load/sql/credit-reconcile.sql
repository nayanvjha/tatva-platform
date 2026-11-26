-- G-24 gap: credits reconciliation. Read-only. Every line it returns is a mismatch to look into;
-- an empty result means the books agree. Run with a read-only login (tatva_admin can read all three).
--   1. balance_vs_ledger: an account whose stored balance is not the sum of its ledger rows.
--   2. balance_vs_last_row: an account whose stored balance is not the newest row's balance_after.
--   3. charge_vs_run: a run whose credits_charged differs from the charge on its ledger rows.
--   4. refund_over_charge: a run refunded more than it was charged.
WITH sums AS (
  SELECT user_id, sum(amount)::bigint AS ledger_sum FROM credit_ledger GROUP BY user_id
), latest AS (
  SELECT DISTINCT ON (user_id) user_id, balance_after
    FROM credit_ledger ORDER BY user_id, created_at DESC, id DESC
), per_run AS (
  SELECT ai_run_id,
         -sum(amount) FILTER (WHERE kind = 'charge')::bigint AS charged,
         coalesce(sum(amount) FILTER (WHERE kind = 'refund'), 0)::bigint AS refunded
    FROM credit_ledger WHERE ai_run_id IS NOT NULL GROUP BY ai_run_id
)
SELECT 'balance_vs_ledger' AS check_name, a.user_id::text AS subject, a.balance::bigint AS stored, coalesce(s.ledger_sum, 0) AS expected
  FROM credit_accounts a LEFT JOIN sums s ON s.user_id = a.user_id
 WHERE a.balance <> coalesce(s.ledger_sum, 0)
UNION ALL
SELECT 'balance_vs_last_row', a.user_id::text, a.balance::bigint, l.balance_after::bigint
  FROM credit_accounts a JOIN latest l ON l.user_id = a.user_id
 WHERE a.balance <> l.balance_after
UNION ALL
SELECT 'charge_vs_run', r.id::text, coalesce(r.credits_charged, 0)::bigint, coalesce(p.charged, 0)
  FROM ai_runs r LEFT JOIN per_run p ON p.ai_run_id = r.id
 WHERE coalesce(r.credits_charged, 0) <> coalesce(p.charged, 0)
   AND (r.credits_charged IS NOT NULL OR p.charged IS NOT NULL)
UNION ALL
SELECT 'refund_over_charge', p.ai_run_id::text, p.refunded, coalesce(p.charged, 0)
  FROM per_run p
 WHERE p.refunded > coalesce(p.charged, 0)
 ORDER BY 1, 2;
