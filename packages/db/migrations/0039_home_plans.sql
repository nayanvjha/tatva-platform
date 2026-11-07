-- 0039 home plans (Plan Studio PS-1, TATVA-DOCS/32-AI-DESIGN-STUDIO/03 §6, D-PS-15). A member's
-- whole-home floor plan (contracts `PlanScene`, schema plan-1, integer mm) stored as append-only
-- versions. Each version keeps the findings and the status the API computed with `@tatva/design`
-- at write time (provenance recomputed first, so a client cannot store "site verified"). Plans are
-- private; there is no share column yet (sharing waits on web sign-in). 0037 and 0038 are other
-- tracks' reservations (RESERVATIONS.md). Forward-only, additive.

CREATE TABLE home_plans (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title            text        NOT NULL,
  current_version  integer     NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT home_plans_title_ck   CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT home_plans_version_ck CHECK (current_version >= 0)
);
CREATE INDEX home_plans_owner_idx ON home_plans (owner_user_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE home_plan_versions (
  plan_id     uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  version     integer     NOT NULL,
  scene       jsonb       NOT NULL,
  findings    jsonb       NOT NULL,
  errors      integer     NOT NULL,
  warnings    integer     NOT NULL,
  status      text        NOT NULL,
  created_by  uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (plan_id, version),
  CONSTRAINT home_plan_versions_version_ck  CHECK (version >= 1),
  CONSTRAINT home_plan_versions_scene_ck    CHECK (jsonb_typeof(scene) = 'object' AND pg_column_size(scene) <= 2097152),
  CONSTRAINT home_plan_versions_findings_ck CHECK (jsonb_typeof(findings) = 'array'),
  CONSTRAINT home_plan_versions_counts_ck   CHECK (errors >= 0 AND warnings >= 0),
  CONSTRAINT home_plan_versions_status_ck   CHECK (status IN ('ai_generated', 'user_edited', 'rule_checked',
    'geometry_validated', 'professionally_reviewed', 'site_verified', 'execution_approved'))
);

CREATE TRIGGER home_plans_set_updated_at BEFORE UPDATE ON home_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- As design_projects (0026): the API reads and writes its own rows behind the owner predicate; the
-- worker erases them with the account; staff read for support.
GRANT SELECT, INSERT, UPDATE, DELETE ON home_plans, home_plan_versions TO tatva_app, tatva_admin, tatva_worker;
