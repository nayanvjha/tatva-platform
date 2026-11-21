-- Seed 052 (EC-020, D-EC-2004): a monthly ceiling on AI spend, now that a real provider can be routed
-- (009a, the Claude adapter). Until now `ai.envelope_paise_month` was left unseeded while OD-08 (the founder's
-- AI budget) was open, so the gateway had no monthly ceiling at all. The value is the "hard cap of Rs 15,000"
-- a month stated for the AI automation line in the Year-1 Technology Budget v2.0 (TATVA-PROPOSAL,
-- Tatva_Year1_Technology_Budget_v2.0.pdf, section 5: Rs 12,000 a month planned, hard cap Rs 15,000).
-- 1,500,000 paise = Rs 15,000. The month's spend is the sum of each run's estimated cost (an upper estimate per
-- adapter, see packages/ai), so the area pauses at or before the real bill reaches the cap. Reaching it pauses
-- every AI capability until the month turns or a super admin raises it in the console (D-MB8-07); OD-08
-- replaces the number. Idempotent: a value staff already set is kept.
INSERT INTO settings (key, value, description) VALUES
  ('ai.envelope_paise_month', '1500000',
   'EC-020 (D-EC-2004): monthly AI spend ceiling in paise (Rs 15,000, the Year-1 Technology Budget v2.0 hard cap) until OD-08')
ON CONFLICT (key) DO NOTHING;
