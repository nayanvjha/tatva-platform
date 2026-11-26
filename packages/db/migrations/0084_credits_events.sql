-- 0084 credits events (Track G gaps pass, G-24). The AI worker writes the `credits_charged` server
-- event in the same transaction that ends a run and charges it (apps/worker/src/ai/credits.ts). The
-- AI jobs run as `tatva_ai` in production, which could not write analytics rows, so the charge would
-- have failed the run. This grants INSERT only: no SELECT, UPDATE or DELETE, so the AI role still
-- cannot read anyone's analytics. The rows are ids and an amount, written `forward_state = 'never'`.
-- Rollback: REVOKE INSERT ON analytics_events FROM tatva_ai.
GRANT INSERT ON analytics_events TO tatva_ai;
