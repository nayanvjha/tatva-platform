-- 0092 ai_runs.answered_model (W0.05 Part B, TATVA-SCENARIO-2 W0.05 Merge the finished Tatva AI 3 branch).
-- The model that actually answered a call made through callCapability() in the API, written only when a
-- fallback route answered instead of the primary. Null when the primary answered, when no answer came,
-- and for every run made before this migration (the worker J-30 path keeps its own ladder).
-- Nullable column only; no backfill, no default, no index (staff read it on one run at a time).
-- Rollback: ALTER TABLE ai_runs DROP COLUMN answered_model.
ALTER TABLE ai_runs ADD COLUMN answered_model text;
ALTER TABLE ai_runs
  ADD CONSTRAINT ai_runs_answered_model_ck CHECK (answered_model IS NULL OR char_length(answered_model) <= 120);
