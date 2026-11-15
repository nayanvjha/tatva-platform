-- 0044 (EC-007, home design ecosystem Prompt 007): the inspiration engine.
--
-- 1. Three optional tags on portfolio projects and library assets, so Ideas can be filtered by home
--    type, budget and room size (spec 12.2 item 2). Words only, no rupee or square-metre figures,
--    so nothing is invented. NULL means "not tagged": a filter never guesses an untagged item in.
-- 2. `idea_views`: each member's recently viewed Ideas (newest 50 kept by the API; the member can
--    clear them). It feeds "Recently viewed" and, counted across members without names, "Trending".
--    Rows go when the member or the photo goes (ON DELETE CASCADE).

CREATE TYPE inspiration_home_type AS ENUM
  ('1bhk', '2bhk', '3bhk', '4bhk_plus', 'independent_house', 'villa');
CREATE TYPE inspiration_budget_band AS ENUM ('essential', 'comfort', 'premium', 'luxury');
CREATE TYPE inspiration_room_size AS ENUM ('compact', 'medium', 'spacious');

ALTER TABLE portfolio_projects
  ADD COLUMN home_type_band inspiration_home_type,
  ADD COLUMN budget_band    inspiration_budget_band,
  ADD COLUMN room_size_band inspiration_room_size;

ALTER TABLE library_assets
  ADD COLUMN home_type_band inspiration_home_type,
  ADD COLUMN budget_band    inspiration_budget_band,
  ADD COLUMN room_size_band inspiration_room_size;

CREATE TABLE idea_views (
  user_id            uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  portfolio_image_id uuid        NOT NULL REFERENCES portfolio_images(id) ON DELETE CASCADE,
  viewed_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, portfolio_image_id)
);
CREATE INDEX idea_views_recent_idx   ON idea_views (user_id, viewed_at DESC);
CREATE INDEX idea_views_trending_idx ON idea_views (viewed_at, portfolio_image_id);
-- Trending also counts saves to boards in the window.
CREATE INDEX board_items_idea_recent_idx ON board_items (created_at, portfolio_image_id)
  WHERE portfolio_image_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON idea_views TO tatva_app;
GRANT SELECT, DELETE ON idea_views TO tatva_admin, tatva_worker;
