-- 0017 ideas: phase MB-4 (roadmap A2 part), TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/05 section 8.1,
-- DDL from 21-AI-MOODBOARD-PLAN/08 Part A.4 with these changes (D-MB4-01, D-MB4-02):
-- * The professional predicate is the shipped public rule (`professionalPublicSql` and `imagePublicSql` in
--   packages/db/src/visibility.ts, expanded below): there is no `professionals.status` column; the account
--   state is `users.status`, and verification suspension sets `verification_status = 'suspended'`
--   (0008 professionals_suspension_ck), so `verification_status = 'verified'` already excludes it. The
--   owner must also hold an active category, as on every public read since P8. migrator.test.ts "0017
--   ideas" proves the view equals that rule plus the Ideas-only conditions over a fixture.
-- * `files.visibility = 'public'` is not used: under D-RW-03 no code sets a file public and "public" means
--   "passes the eligibility rule" (D-MB2-10).
-- * `is_main` is the effective cover: the chosen cover while it is eligible, else the first eligible photo
--   by sort order (the P6 cover rule), computed over the eligible photos of the project.
-- * `pro_newest` (each professional's newest publication) is in the view, so the feed order of 08 B.1 needs
--   no window in the caller.
-- * Blocks are applied per viewer in the query layer (apps/api/src/modules/ideas/ideas.query.ts), not here.
-- Plain view, not materialised (J-23 only if the p95 budget is missed, prompt 05 section 6).

CREATE TYPE style_status AS ENUM ('draft', 'active', 'inactive');

CREATE TABLE styles (
  id             uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           citext       NOT NULL UNIQUE,
  name           text         NOT NULL,
  descriptor     text,
  status         style_status NOT NULL DEFAULT 'draft',
  sort_order     integer      NOT NULL DEFAULT 0,
  replacement_id uuid         REFERENCES styles(id) ON DELETE SET NULL,
  introduced_in  integer      NOT NULL REFERENCES taxonomy_versions(version),
  retired_in     integer      REFERENCES taxonomy_versions(version),
  created_at     timestamptz  NOT NULL DEFAULT now(),
  updated_at     timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT styles_slug_ck        CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT styles_name_ck        CHECK (char_length(name) BETWEEN 2 AND 40),
  CONSTRAINT styles_descriptor_ck  CHECK (descriptor IS NULL OR char_length(descriptor) <= 200),
  CONSTRAINT styles_replacement_ck CHECK (replacement_id IS NULL OR (status = 'inactive' AND replacement_id <> id))
);
CREATE TRIGGER styles_set_updated_at BEFORE UPDATE ON styles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX styles_status_idx ON styles (status, sort_order);

CREATE TABLE portfolio_project_styles (
  project_id uuid        NOT NULL REFERENCES portfolio_projects(id) ON DELETE CASCADE,
  style_id   uuid        NOT NULL REFERENCES styles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, style_id)
);
CREATE INDEX portfolio_project_styles_style_idx ON portfolio_project_styles (style_id, project_id);

-- At most two styles per project: enforced by the service (422 STYLE_LIMIT) and by this trigger.
CREATE OR REPLACE FUNCTION portfolio_styles_max2() RETURNS trigger AS $$
BEGIN
  IF (SELECT count(*) FROM portfolio_project_styles WHERE project_id = NEW.project_id) >= 2 THEN
    RAISE EXCEPTION 'portfolio_styles_max2' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER portfolio_project_styles_max2 BEFORE INSERT ON portfolio_project_styles
  FOR EACH ROW EXECUTE FUNCTION portfolio_styles_max2();

ALTER TABLE portfolio_projects
  ADD COLUMN show_in_ideas boolean NOT NULL DEFAULT true,
  ADD COLUMN search_text   text    NOT NULL DEFAULT '';
-- Plain CREATE INDEX: the migrator runs each file in one transaction, so CONCURRENTLY is refused.
CREATE INDEX portfolio_projects_search_trgm_idx ON portfolio_projects USING gin (search_text gin_trgm_ops);

ALTER TABLE portfolio_images
  ADD COLUMN room_type         room_type,
  ADD COLUMN ideas_excluded_at timestamptz,
  ADD COLUMN ideas_excluded_by uuid REFERENCES staff(id) ON DELETE SET NULL,
  ADD CONSTRAINT portfolio_images_excluded_by_ck CHECK (ideas_excluded_by IS NULL OR ideas_excluded_at IS NOT NULL);
CREATE INDEX portfolio_images_room_idx ON portfolio_images (room_type) WHERE ideas_excluded_at IS NULL;
-- portfolio_images_project_idx (project_id, sort_order) and portfolio_feed_idx
-- (professional_id, published_at, id) already exist (0007); nothing else is added before EXPLAIN says so.

CREATE VIEW ideas AS
SELECT e.idea_id, e.file_id, e.project_id, e.professional_id, e.owner_user_id, e.category_id, e.locality_id,
       e.room_type, e.caption, e.sort_order, e.pair_role, e.pair_key, e.published_at,
       (row_number() OVER (PARTITION BY e.project_id
                               ORDER BY e.is_cover DESC, e.sort_order, e.idea_id) = 1) AS is_main,
       max(e.published_at) OVER (PARTITION BY e.professional_id)          AS pro_newest
  FROM (
    SELECT pi.id                                AS idea_id,
           pi.file_id,
           pi.project_id,
           pp.professional_id,
           pr.user_id                           AS owner_user_id,
           pp.category_id,
           pp.locality_id,
           COALESCE(pi.room_type, pp.room_type) AS room_type,
           pi.caption,
           pi.sort_order,
           pi.pair_role,
           pi.pair_key,
           pp.published_at,
           (pi.id = pp.cover_image_id)          AS is_cover
      FROM portfolio_images pi
      JOIN portfolio_projects pp ON pp.id = pi.project_id
      JOIN professionals     pr ON pr.id = pp.professional_id
      JOIN users              u ON u.id  = pr.user_id
      JOIN files              f ON f.id  = pi.file_id
     WHERE -- the P8 public image and professional rule (imagePublicSql, professionalPublicSql)
           f.scan_status = 'clean'
       AND f.exif_stripped
       AND f.moderation_status = 'approved'
       AND f.deleted_at IS NULL
       AND pi.moderation_hidden_at IS NULL
       AND pp.status = 'published'
       AND pp.deleted_at IS NULL
       AND pp.moderation_hidden_at IS NULL
       AND pr.deleted_at IS NULL
       AND u.status = 'active'
       AND pr.verification_status = 'verified'
       AND (EXISTS (SELECT 1 FROM categories vis_c
                     WHERE vis_c.status = 'active' AND vis_c.id = pr.primary_category_id)
         OR EXISTS (SELECT 1 FROM professional_categories vis_pc
                      JOIN categories vis_c2 ON vis_c2.id = vis_pc.category_id
                     WHERE vis_pc.professional_id = pr.id AND vis_c2.status = 'active'))
           -- Ideas only
       AND pp.published_at IS NOT NULL
       AND pp.show_in_ideas
       AND pp.ai_edited = false                              -- A2 default: AI-edited projects excluded (D-MB4-03)
       AND pi.ideas_excluded_at IS NULL
       AND (pi.pair_role IS NULL OR pi.pair_role = 'after')  -- never the "before" half
       AND f.source_kind = 'user_upload'                     -- never an AI, licensed or Tatva-owned file (OD-01, AI rule 7)
  ) e;

GRANT SELECT ON styles TO tatva_app, tatva_worker, tatva_ai;
GRANT SELECT, INSERT, UPDATE ON styles TO tatva_admin;
GRANT SELECT, INSERT, DELETE ON portfolio_project_styles TO tatva_app, tatva_admin, tatva_worker;
GRANT SELECT ON portfolio_project_styles TO tatva_ai;
GRANT SELECT ON ideas TO tatva_app, tatva_admin, tatva_worker, tatva_ai;
