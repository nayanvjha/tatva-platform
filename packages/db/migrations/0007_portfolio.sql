-- 0007 portfolio: migration batch M4, rest (spec v1.1 §7 M4 rows 2 and 3, P6).
-- portfolio_projects and portfolio_images exactly as 07-TATVA-MVP-DATABASE v1.1 §3.6.2 and §3.6.3,
-- with `published_at` set once at first publication (G-21, D-P6-01). Two additions the P6 plan
-- proposed: `portfolio_purge_idx` for the 30-day purge (J-16) and `portfolio_images_crop_ck`.
-- Railway has no public bucket (D-RW-03): nothing here makes a file public; `files.visibility`
-- is left untouched by the portfolio.

CREATE TYPE room_type       AS ENUM ('living', 'bedroom', 'master_bedroom', 'kids_bedroom', 'kitchen', 'dining',
                                     'bathroom', 'balcony', 'study', 'pooja', 'foyer', 'utility', 'other');
CREATE TYPE portfolio_status AS ENUM ('draft', 'published', 'hidden', 'held_for_review');
CREATE TYPE image_pair_role  AS ENUM ('before', 'after');

CREATE TABLE portfolio_projects (
  id                    uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id       uuid             NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
  title                 text             NOT NULL,
  category_id           uuid             NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  service_ids           uuid[]           NOT NULL DEFAULT '{}',
  room_type             room_type,
  locality_id           uuid             REFERENCES localities(id) ON DELETE RESTRICT,
  year                  smallint,
  description           text,
  cover_image_id        uuid,
  ai_edited             boolean          NOT NULL DEFAULT false,
  rights_confirmed_at   timestamptz,
  status                portfolio_status NOT NULL DEFAULT 'draft',
  moderation_hidden_at  timestamptz,
  sort_order            integer          NOT NULL DEFAULT 0,
  published_at          timestamptz,
  created_at            timestamptz      NOT NULL DEFAULT now(),
  updated_at            timestamptz      NOT NULL DEFAULT now(),
  deleted_at            timestamptz,
  CONSTRAINT portfolio_title_ck          CHECK (char_length(title) BETWEEN 3 AND 80),
  CONSTRAINT portfolio_services_ck       CHECK (cardinality(service_ids) <= 20),
  CONSTRAINT portfolio_desc_ck           CHECK (description IS NULL OR char_length(description) <= 600),
  CONSTRAINT portfolio_year_ck           CHECK (year IS NULL OR year BETWEEN 1980 AND 2100),
  CONSTRAINT portfolio_publish_rights_ck CHECK (status <> 'published' OR (rights_confirmed_at IS NOT NULL AND published_at IS NOT NULL)),
  CONSTRAINT portfolio_moderation_ck     CHECK (moderation_hidden_at IS NULL OR status <> 'published'),
  CONSTRAINT portfolio_deleted_ck        CHECK (deleted_at IS NULL OR status <> 'published')
);

CREATE TABLE portfolio_images (
  id                   uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid            NOT NULL REFERENCES portfolio_projects(id) ON DELETE CASCADE,
  file_id              uuid            NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
  caption              text,
  pair_role            image_pair_role,
  pair_key             uuid,
  crop                 jsonb,
  sort_order           integer         NOT NULL DEFAULT 0,
  moderation_hidden_at timestamptz,
  created_at           timestamptz     NOT NULL DEFAULT now(),
  updated_at           timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT portfolio_images_file_uq    UNIQUE (project_id, file_id),
  CONSTRAINT portfolio_images_pair_ck    CHECK ((pair_role IS NULL) = (pair_key IS NULL)),
  CONSTRAINT portfolio_images_caption_ck CHECK (caption IS NULL OR char_length(caption) <= 300),
  CONSTRAINT portfolio_images_crop_ck    CHECK (crop IS NULL OR jsonb_typeof(crop) = 'object')
);

-- The cover points at one of the project's images; it waited for portfolio_images (as D-P4-01).
ALTER TABLE portfolio_projects
  ADD CONSTRAINT portfolio_projects_cover_image_id_fkey FOREIGN KEY (cover_image_id) REFERENCES portfolio_images(id) ON DELETE SET NULL;

CREATE INDEX portfolio_category_idx       ON portfolio_projects (category_id);
CREATE INDEX portfolio_feed_idx           ON portfolio_projects (professional_id, published_at, id) WHERE status = 'published' AND deleted_at IS NULL;
CREATE INDEX portfolio_held_idx           ON portfolio_projects (updated_at) WHERE status = 'held_for_review';
CREATE INDEX portfolio_pro_order_idx      ON portfolio_projects (professional_id, sort_order) WHERE deleted_at IS NULL;
CREATE INDEX portfolio_purge_idx          ON portfolio_projects (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX portfolio_images_file_idx    ON portfolio_images (file_id);
CREATE INDEX portfolio_images_project_idx ON portfolio_images (project_id, sort_order);

CREATE TRIGGER portfolio_projects_set_updated_at BEFORE UPDATE ON portfolio_projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER portfolio_images_set_updated_at   BEFORE UPDATE ON portfolio_images   FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON portfolio_projects, portfolio_images TO tatva_app, tatva_admin, tatva_worker;
