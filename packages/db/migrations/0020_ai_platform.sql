-- 0020 AI platform (MB-8, roadmap A8, TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/09 section 8.1, 21/08 A.6).
-- One gateway for every AI capability: runs, outputs, usage, prompts, evaluation runs.
-- Built with the fake adapter only: OD-02 (MVP-D-003) and OD-03 are not signed (D-MB8-01).
-- Deviations from the prompt DDL (D-MB8-03):
-- * tatva_ai gets UPDATE on the mutable ai_runs columns only. A column REVOKE cannot narrow a
--   table-wide UPDATE grant in PostgreSQL, so the prompt's GRANT UPDATE plus REVOKE UPDATE (cols)
--   would have left user_id, capability, input_hash and consent_version writable.
-- * legal_notice_kind gains 'ai_processing' and report_target gains 'ai_output'. Neither value is
--   used in this file (the migrator runs each file in one transaction); seed 014 inserts the notice.

CREATE TYPE ai_capability AS ENUM ('room_analysis', 'room_redesign', 'design_brief', 'moodboard',
                                   'pro_brief', 'boq_draft', 'client_update');
-- never 'measurement' (AI spec 14-MVP-DEFINITION/09 section 2)
CREATE TYPE ai_run_status AS ENUM ('queued', 'running', 'partial', 'done', 'failed', 'cancelled',
                                   'blocked_policy', 'unclear_photo');
CREATE TYPE ai_feedback   AS ENUM ('liked', 'wrong_room', 'changed_structure', 'wrong_style',
                                   'low_quality', 'other');

ALTER TYPE legal_notice_kind ADD VALUE IF NOT EXISTS 'ai_processing';
ALTER TYPE report_target ADD VALUE IF NOT EXISTS 'ai_output';

CREATE TABLE ai_prompts (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  capability  ai_capability NOT NULL,
  version     text          NOT NULL,
  owner       text          NOT NULL,
  system      text          NOT NULL,
  template    text          NOT NULL,
  schema      jsonb         NOT NULL,
  active      boolean       NOT NULL DEFAULT false,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT ai_prompts_uq UNIQUE (capability, version)
);
CREATE UNIQUE INDEX ai_prompts_active_uq ON ai_prompts (capability) WHERE active;

CREATE TABLE ai_runs (
  id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid          NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  capability          ai_capability NOT NULL,
  status              ai_run_status NOT NULL DEFAULT 'queued',
  parent_run_id       uuid          REFERENCES ai_runs(id) ON DELETE SET NULL,
  provider            text,
  model_id            text,
  region              text,
  prompt_version      text          NOT NULL,
  input_hash          text          NOT NULL,
  input_file_ids      uuid[]        NOT NULL DEFAULT '{}',
  params              jsonb         NOT NULL DEFAULT '{}'::jsonb,
  output              jsonb,
  progress            jsonb         NOT NULL DEFAULT '{}'::jsonb,
  attempt             smallint      NOT NULL DEFAULT 0,
  tokens_in           integer       NOT NULL DEFAULT 0,
  tokens_out          integer       NOT NULL DEFAULT 0,
  images_out          smallint      NOT NULL DEFAULT 0,
  cost_paise          integer       NOT NULL DEFAULT 0,
  latency_ms          integer,
  error_code          text,
  consent_version     text          NOT NULL,
  data_left_india     boolean       NOT NULL,
  cancel_requested_at timestamptz,
  started_at          timestamptz,
  finished_at         timestamptz,
  reviewed_at         timestamptz,
  created_at          timestamptz   NOT NULL DEFAULT now(),
  updated_at          timestamptz   NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  CONSTRAINT ai_runs_input_hash_ck CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ai_runs_cost_ck       CHECK (cost_paise >= 0),
  CONSTRAINT ai_runs_attempt_ck    CHECK (attempt BETWEEN 0 AND 10)
);
CREATE INDEX ai_runs_user_idx         ON ai_runs (user_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX ai_runs_one_active_uq ON ai_runs (user_id) WHERE status IN ('queued', 'running', 'partial');
CREATE INDEX ai_runs_dedupe_idx       ON ai_runs (user_id, capability, input_hash, created_at DESC);
CREATE INDEX ai_runs_cost_idx         ON ai_runs (created_at, capability) INCLUDE (cost_paise, status);

CREATE TABLE ai_run_outputs (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id         uuid        NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE,
  variant_index  smallint    NOT NULL,
  file_id        uuid        REFERENCES files(id) ON DELETE SET NULL,
  kept           boolean     NOT NULL DEFAULT false,
  kept_at        timestamptz,
  feedback       ai_feedback,
  feedback_text  text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_run_outputs_uq    UNIQUE (run_id, variant_index),
  CONSTRAINT ai_run_outputs_fb_ck CHECK (feedback_text IS NULL OR char_length(feedback_text) <= 300),
  CONSTRAINT ai_run_outputs_kept_ck CHECK (kept OR kept_at IS NULL)
);
CREATE INDEX ai_run_outputs_file_idx ON ai_run_outputs (file_id) WHERE file_id IS NOT NULL;

-- MB-3 left board_items.ai_run_output_id without a foreign key (0015); it lands here.
ALTER TABLE board_items ADD CONSTRAINT board_items_ai_output_fkey
  FOREIGN KEY (ai_run_output_id) REFERENCES ai_run_outputs(id) ON DELETE SET NULL;

CREATE TABLE ai_usage (
  user_id      uuid          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capability   ai_capability NOT NULL,
  period_start date          NOT NULL,
  count        integer       NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, capability, period_start),
  CONSTRAINT ai_usage_count_ck CHECK (count >= 0)
);

CREATE TABLE ai_eval_runs (
  id             uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  capability     ai_capability NOT NULL,
  set_version    text          NOT NULL,
  provider       text          NOT NULL,
  model_id       text          NOT NULL,
  prompt_version text          NOT NULL,
  results        jsonb         NOT NULL,
  summary        jsonb         NOT NULL,
  run_by         text          NOT NULL,
  created_at     timestamptz   NOT NULL DEFAULT now()
);

CREATE TRIGGER ai_runs_set_updated_at BEFORE UPDATE ON ai_runs FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Grants (prompt 09 section 8.1, column-level for tatva_ai per D-MB8-03).
GRANT SELECT, INSERT, UPDATE ON ai_runs, ai_run_outputs, ai_usage TO tatva_app;
GRANT SELECT ON ai_prompts TO tatva_app, tatva_worker, tatva_ai;
GRANT SELECT, INSERT, UPDATE ON ai_prompts TO tatva_admin;
GRANT SELECT ON ai_runs TO tatva_ai;
GRANT UPDATE (status, provider, model_id, region, output, progress, attempt, tokens_in, tokens_out,
              images_out, cost_paise, latency_ms, error_code, started_at, finished_at, updated_at)
  ON ai_runs TO tatva_ai;
GRANT SELECT, INSERT, UPDATE ON ai_run_outputs TO tatva_ai;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_usage TO tatva_worker;
GRANT SELECT, UPDATE ON ai_runs, ai_run_outputs TO tatva_worker;
GRANT SELECT, UPDATE ON ai_runs TO tatva_admin;
GRANT SELECT ON ai_run_outputs, ai_usage, ai_eval_runs TO tatva_admin;
GRANT INSERT ON ai_eval_runs TO tatva_ai, tatva_admin;
-- J-10 and J-31 erase runs and outputs (deletion map, worker role).
GRANT DELETE ON ai_runs, ai_run_outputs TO tatva_worker;
