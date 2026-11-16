-- 0047 home projects (BF-081 running DS-009, 32-AI-DESIGN-STUDIO IMPLEMENTATION-PROMPTS). A home
-- project is the member's list above plans: a name, the saved brief, and (BF-081, D-BF-0812) the
-- beginner's requirements and the conversation and locks of the design. Plans belong to one
-- project. "Home project" is a third meaning of "project", separate from `design_projects` (room
-- designer) and professionals' portfolio projects. 0046 is EC-009's reservation (RESERVATIONS.md).
-- Forward-only and additive: `home_plans.project_id` stays nullable in this release (expand only,
-- D-RW-06); the backfill gives every existing plan, deleted ones too, its own project so the
-- column can become NOT NULL later.

CREATE TABLE home_projects (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id  uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name           text        NOT NULL,
  brief          jsonb,
  requirements   jsonb,
  design         jsonb,
  archived_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT home_projects_name_ck         CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT home_projects_brief_ck        CHECK (brief IS NULL OR jsonb_typeof(brief) = 'object'),
  CONSTRAINT home_projects_requirements_ck CHECK (requirements IS NULL OR jsonb_typeof(requirements) = 'object'),
  CONSTRAINT home_projects_design_ck       CHECK (design IS NULL OR (jsonb_typeof(design) = 'object'
                                                  AND pg_column_size(design) <= 524288))
);
CREATE INDEX home_projects_owner_idx ON home_projects (owner_user_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE TRIGGER home_projects_set_updated_at BEFORE UPDATE ON home_projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE home_plans ADD COLUMN project_id uuid REFERENCES home_projects(id) ON DELETE RESTRICT;
CREATE INDEX home_plans_project_idx ON home_plans (project_id, updated_at DESC)
  WHERE deleted_at IS NULL;

-- Backfill: one project per plan, named after the plan, owned by the plan's owner, deleted with it.
DO $$
DECLARE
  p record;
  new_id uuid;
BEGIN
  FOR p IN SELECT id, owner_user_id, title, created_at, deleted_at FROM home_plans WHERE project_id IS NULL LOOP
    INSERT INTO home_projects (owner_user_id, name, created_at, deleted_at)
    VALUES (p.owner_user_id, p.title, p.created_at, p.deleted_at)
    RETURNING id INTO new_id;
    UPDATE home_plans SET project_id = new_id, updated_at = updated_at WHERE id = p.id;
  END LOOP;
END $$;

-- As home_plans (0039): the API reads and writes its own rows behind the owner predicate; the worker
-- erases them with the account; staff read for support.
GRANT SELECT, INSERT, UPDATE, DELETE ON home_projects TO tatva_app, tatva_admin, tatva_worker;
