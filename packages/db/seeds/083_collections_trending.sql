-- Seed 070 (G-07, Track G collections web). Trending and the collections home section minimums.
-- Every number is a target from 07_COLLECTIONS.md section 4, not a measurement. Trending needs at
-- least `min_activity` real saves plus views in 14 days across the site before the section shows,
-- so two views never make a trend. Idempotent.
INSERT INTO settings (key, value, description) VALUES
  ('collections.trending', '{"window_days":14,"min_activity":20,"min_items":8}',
   'Collections (G-07): Trending from real saves and views in the window; absent below min_activity; targets'),
  ('collections.home_minimums',
   '{"featured":3,"trending":8,"recent":8,"editors_picks":6,"popular_rooms":6,"styles":6,"colours":6,"materials":6,"space_saving":6,"luxury":6,"seasonal":6}',
   'Collections (G-07): fewest items a collections home section needs before it is drawn (07 section 4 targets)')
ON CONFLICT (key) DO NOTHING;
