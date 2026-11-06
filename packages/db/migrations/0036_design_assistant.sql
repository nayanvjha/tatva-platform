-- 0036 design assistant (Track B Part 9, TB9.2; TATVA-DOCS/17-BUILD-ROADMAP/phases/TB9-PLAN.md section 4,
-- D-TB-68, D-TB-69). The `design_assistant` AI capability and one conversation per design project and member.
-- The migrator runs each file in one transaction, and a value added with ALTER TYPE ... ADD VALUE cannot be
-- used in the transaction that adds it: nothing in this file uses it. Seed 028 (its own transaction, after
-- every migration) writes the settings and the prompt row that name it. Forward-only, additive.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'design_assistant';

-- One session per project and member: the assistant state, the brief (contracts `AssistantBrief`), the kept
-- turns (contracts `AssistantTurn`, at most 40, oldest dropped by the API) and the open conflicts. `version`
-- is the optimistic lock: every write is `WHERE version = <read version>`. Each turn names its `ai_runs` id.
CREATE TABLE design_assistant_sessions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  user_id         uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state           text        NOT NULL DEFAULT 'intake',
  brief           jsonb       NOT NULL,
  turns           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  open_conflicts  jsonb       NOT NULL DEFAULT '[]'::jsonb,
  version         integer     NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT design_assistant_sessions_uq          UNIQUE (project_id, user_id),
  CONSTRAINT design_assistant_sessions_state_ck    CHECK (state IN ('intake', 'briefing', 'await_user', 'conflict',
                                                                     'ready', 'proposing', 'proposed')),
  CONSTRAINT design_assistant_sessions_brief_ck    CHECK (jsonb_typeof(brief) = 'object'),
  CONSTRAINT design_assistant_sessions_turns_ck    CHECK (jsonb_typeof(turns) = 'array' AND jsonb_array_length(turns) <= 40),
  CONSTRAINT design_assistant_sessions_conflicts_ck CHECK (jsonb_typeof(open_conflicts) = 'array'),
  CONSTRAINT design_assistant_sessions_version_ck  CHECK (version >= 0)
);
CREATE INDEX design_assistant_sessions_user_idx ON design_assistant_sessions (user_id);

CREATE TRIGGER design_assistant_sessions_set_updated_at BEFORE UPDATE ON design_assistant_sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- As design_projects (0026): the API reads and writes its own rows behind the owner predicate; the worker
-- erases with the account (cascade); staff read for support.
GRANT SELECT, INSERT, UPDATE, DELETE ON design_assistant_sessions TO tatva_app, tatva_admin, tatva_worker;
