-- 0096 Tatva AI release scorecard (Scenario 2 W1.02; WP-06, D-RM-05; TATVA-ROADMAP/10 section 3).
-- * `scorecard_runs`: one scored run of a release against the benchmark home (set benchmark-home-v1).
--   Code-scored categories are written when the run starts; a decision is a new row that supersedes
--   the run, never an edit. Append-only: a trigger refuses UPDATE and DELETE for every role.
-- * `scorecard_ratings`: one staff rater's scores for a run (usefulness, safety, traceability) and any
--   safety failure seen. One row per run and rater; append-only.
-- * Additive only. Rollback: drop both tables and the trigger function.

CREATE TABLE scorecard_runs (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  release             text        NOT NULL CHECK (length(release) BETWEEN 1 AND 80),
  set_version         text        NOT NULL,
  adapter             text        NOT NULL,
  capabilities        text[]      NOT NULL CHECK (cardinality(capabilities) >= 1),
  category_scores     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  cases               jsonb       NOT NULL DEFAULT '[]'::jsonb,
  weighted_total      numeric(4, 2) CHECK (weighted_total BETWEEN 1 AND 5),
  safety_failures     text[]      NOT NULL DEFAULT '{}',
  rater_staff_ids     uuid[]      NOT NULL DEFAULT '{}',
  decision            text        NOT NULL DEFAULT 'pending'
                      CHECK (decision IN ('pending', 'roll_out', 'pilot', 'do_not_use', 'reject')),
  eval_run_ids        uuid[]      NOT NULL DEFAULT '{}',
  supersedes_id       uuid        REFERENCES scorecard_runs(id) ON DELETE RESTRICT,
  created_by_staff_id uuid        REFERENCES staff(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scorecard_runs_decided_ck CHECK (decision = 'pending' OR weighted_total IS NOT NULL)
);
CREATE UNIQUE INDEX scorecard_runs_supersedes_uq ON scorecard_runs (supersedes_id)
  WHERE supersedes_id IS NOT NULL;
CREATE INDEX scorecard_runs_release_idx ON scorecard_runs (release, created_at DESC);

CREATE TABLE scorecard_ratings (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id          uuid        NOT NULL REFERENCES scorecard_runs(id) ON DELETE RESTRICT,
  rater_staff_id  uuid        NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
  scores          jsonb       NOT NULL,
  safety_failures text[]      NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scorecard_ratings_uq UNIQUE (run_id, rater_staff_id)
);

CREATE FUNCTION scorecard_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'scorecard rows are append-only' USING ERRCODE = 'check_violation';
END;
$$;
CREATE TRIGGER scorecard_runs_append_only BEFORE UPDATE OR DELETE ON scorecard_runs
  FOR EACH ROW EXECUTE FUNCTION scorecard_append_only();
CREATE TRIGGER scorecard_ratings_append_only BEFORE UPDATE OR DELETE ON scorecard_ratings
  FOR EACH ROW EXECUTE FUNCTION scorecard_append_only();

GRANT SELECT, INSERT ON scorecard_runs, scorecard_ratings TO tatva_app;
GRANT SELECT ON scorecard_runs, scorecard_ratings TO tatva_admin;
