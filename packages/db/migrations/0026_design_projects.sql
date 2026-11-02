-- 0026 design projects (written as 0024 on branch ai-design-slice; renumbered under D-TB-02 because
-- main took 0024 for A4 and 0025 for the Design Studio): AI design platform vertical slice (TATVA-DOCS/26-AI-DESIGN-PLATFORM, doc 03 §4).
-- A member's room project holds a canonical scene graph (contracts `DesignScene`, integer mm) as
-- append-only versions; each version stores the deterministic validation report computed by the API
-- with `@tatva/design` at write time. Projects are private; a link share stores only a SHA-256 hash of
-- the token (as board_shares does). An adapted project keeps the source idea id and an attribution
-- snapshot; the professional's photo and project are never modified. Forward-only, additive.

CREATE TYPE design_visibility AS ENUM ('private', 'link');

CREATE TABLE design_projects (
  id               uuid              PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id    uuid              NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title            text              NOT NULL,
  room_type        room_type         NOT NULL,
  source_idea_id   uuid              REFERENCES portfolio_images(id) ON DELETE SET NULL,
  attribution      jsonb,                                            -- {professional_name, professional_slug}
  visibility       design_visibility NOT NULL DEFAULT 'private',
  share_token_hash text,
  current_version  integer           NOT NULL DEFAULT 0,             -- 0: no room entered yet
  created_at       timestamptz       NOT NULL DEFAULT now(),
  updated_at       timestamptz       NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT design_projects_title_ck       CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT design_projects_version_ck     CHECK (current_version >= 0),
  CONSTRAINT design_projects_attribution_ck CHECK (attribution IS NULL OR jsonb_typeof(attribution) = 'object'),
  CONSTRAINT design_projects_share_ck       CHECK (
      (visibility = 'private' AND share_token_hash IS NULL)
   OR (visibility = 'link' AND share_token_hash IS NOT NULL AND share_token_hash ~ '^[0-9a-f]{64}$'))
);
CREATE INDEX design_projects_owner_idx ON design_projects (owner_user_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX design_projects_share_uq ON design_projects (share_token_hash)
  WHERE share_token_hash IS NOT NULL;

CREATE TABLE design_versions (
  project_id  uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  version     integer     NOT NULL,
  scene       jsonb       NOT NULL,
  validation  jsonb       NOT NULL,
  errors      integer     NOT NULL,
  warnings    integer     NOT NULL,
  readiness   text        NOT NULL,
  created_by  uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, version),
  CONSTRAINT design_versions_version_ck    CHECK (version >= 1),
  CONSTRAINT design_versions_scene_ck      CHECK (jsonb_typeof(scene) = 'object'),
  CONSTRAINT design_versions_validation_ck CHECK (jsonb_typeof(validation) = 'object'),
  CONSTRAINT design_versions_counts_ck     CHECK (errors >= 0 AND warnings >= 0),
  CONSTRAINT design_versions_readiness_ck  CHECK (readiness IN ('concept_only', 'needs_site_verification', 'ready_for_review'))
);

CREATE TRIGGER design_projects_set_updated_at BEFORE UPDATE ON design_projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON design_projects, design_versions TO tatva_app, tatva_admin, tatva_worker;
