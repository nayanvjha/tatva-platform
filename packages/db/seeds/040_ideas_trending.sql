-- Seed 040 (EC-007). `ideas.trending`: Trending counts different people who saved an Idea to a board
-- or opened it in the last `window_days`; an Idea appears only when `min_people` or more reached it,
-- and at most `limit` are listed. Values PROPOSED (not from a study); staff change them with
-- `settings:set` and a reason. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('ideas.trending', '{"window_days":14,"min_people":3,"limit":20}',
   'Trending Ideas: window in days, the fewest different people, list size (EC-007, PROPOSED)')
ON CONFLICT (key) DO NOTHING;
