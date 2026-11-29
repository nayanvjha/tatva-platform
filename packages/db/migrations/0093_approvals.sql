-- 0093 the unified approval record (Scenario 2 W0.04; decision "one append-only approvals table,
-- recording the exact version and a content hash; Tatva AI never creates an approval",
-- TATVA-SCENARIO-2/05-ARCHITECTURAL-DECISIONS.md). Migration 0092 was reserved for this feature but
-- W0.05 took it first (ai_runs.answered_model), so this is 0093.
--
-- `approvals`: one row per human decision on a subject at a version, in the same transaction as the
-- flow's own write (estimate accept and decline, plan quote accept and withdraw, execution approve
-- and withdraw, redesign approve and withdraw, and the generic design approval). The four source
-- tables are not changed and stay the screens' source; this is the one history a dispute reads.
--
-- * Append-only. tatva_app may only INSERT and SELECT. The freeze trigger refuses every DELETE and
--   allows exactly two UPDATEs: `approver_name_snapshot` to the fixed former-member wording (account
--   erasure, worker J-10) and `home_project_id` to NULL (the ON DELETE SET NULL of an erased home
--   project). Nothing else ever changes.
-- * A withdrawal, a rejection and a supersession are new rows. Each new decision on a subject, scope
--   and approver role points at the previous one (`supersedes_id`), so the chain is readable whole. A
--   unique index on `supersedes_id` and one on the first row of each chain refuse a second writer
--   that read the same head (backing the advisory lock the API takes per subject and scope).
-- * `subject_id` has no foreign key on purpose: plans, quotes, jobs and room designs are deleted by
--   account erasure, and a cascade into this frozen table would fail erasure. The row keeps the ids.
-- * `content_hash` is SHA-256 of the canonical JSON of the approved snapshot (`@tatva/core`
--   approvals.ts), built from the frozen source rows by the API and by the backfill alike.
-- * `pins` holds the versions the decision was made against (an estimate pins the job's design
--   version; the job has no plan of its own, so its plan pin is null).
-- * `backfilled` marks rows written later for decisions made before this table (worker
--   approvals-backfill, dry-run first).
--
-- Rollback strategy (forward-only migrator): a later migration DROPs the table, its trigger and its
-- function. The source tables still hold every original decision.

CREATE TABLE approvals (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  home_project_id        uuid        REFERENCES home_projects(id) ON DELETE SET NULL,
  subject_kind           text        NOT NULL,
  subject_id             uuid        NOT NULL,
  subject_version        integer     NOT NULL,
  subject_ref_id         uuid,
  scope                  text        NOT NULL,
  decision               text        NOT NULL,
  approver_user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approver_role          text        NOT NULL,
  approver_name_snapshot text        NOT NULL,
  wording_version        text        NOT NULL,
  wording                text        NOT NULL DEFAULT '',
  content_hash           text        NOT NULL,
  pins                   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  supersedes_id          uuid        REFERENCES approvals(id) ON DELETE RESTRICT,
  backfilled             boolean     NOT NULL DEFAULT false,
  decided_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approvals_kind_ck     CHECK (subject_kind IN ('estimate', 'plan_quote', 'execution', 'redesign',
                                                         'plan_version', 'design_version')),
  CONSTRAINT approvals_scope_ck    CHECK (scope IN ('commercial', 'design', 'execution')),
  CONSTRAINT approvals_decision_ck CHECK (decision IN ('approved', 'rejected', 'withdrawn', 'superseded')),
  CONSTRAINT approvals_role_ck     CHECK (approver_role IN ('homeowner', 'professional')),
  CONSTRAINT approvals_version_ck  CHECK (subject_version >= 0),
  CONSTRAINT approvals_hash_ck     CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT approvals_name_ck     CHECK (char_length(approver_name_snapshot) BETWEEN 1 AND 120),
  CONSTRAINT approvals_wording_ck  CHECK (char_length(wording) <= 600
                                          AND char_length(wording_version) BETWEEN 1 AND 40),
  CONSTRAINT approvals_pins_ck     CHECK (jsonb_typeof(pins) = 'object' AND pg_column_size(pins) <= 2048),
  CONSTRAINT approvals_self_ck     CHECK (supersedes_id IS NULL OR supersedes_id <> id)
);

-- One chain per subject, scope and approver role: one first row, and each row is superseded once.
CREATE UNIQUE INDEX approvals_first_uq ON approvals (subject_kind, subject_id, scope, approver_role)
  WHERE supersedes_id IS NULL;
CREATE UNIQUE INDEX approvals_supersedes_uq ON approvals (supersedes_id) WHERE supersedes_id IS NOT NULL;
CREATE INDEX approvals_project_idx ON approvals (home_project_id, subject_kind, subject_id);
CREATE INDEX approvals_subject_idx ON approvals (subject_kind, subject_id, scope, approver_role, decided_at);
CREATE INDEX approvals_approver_idx ON approvals (approver_user_id);

CREATE FUNCTION approvals_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approvals rows are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.subject_kind, NEW.subject_id, NEW.subject_version, NEW.subject_ref_id, NEW.scope,
      NEW.decision, NEW.approver_user_id, NEW.approver_role, NEW.wording_version, NEW.wording,
      NEW.content_hash, NEW.pins, NEW.supersedes_id, NEW.backfilled, NEW.decided_at)
     IS DISTINCT FROM
     (OLD.id, OLD.subject_kind, OLD.subject_id, OLD.subject_version, OLD.subject_ref_id, OLD.scope,
      OLD.decision, OLD.approver_user_id, OLD.approver_role, OLD.wording_version, OLD.wording,
      OLD.content_hash, OLD.pins, OLD.supersedes_id, OLD.backfilled, OLD.decided_at)
  THEN
    RAISE EXCEPTION 'approvals rows are append-only' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.approver_name_snapshot IS DISTINCT FROM OLD.approver_name_snapshot
     AND NEW.approver_name_snapshot <> 'Former Tatva member' THEN
    RAISE EXCEPTION 'an approver name changes only to the former-member wording' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.home_project_id IS DISTINCT FROM OLD.home_project_id AND NEW.home_project_id IS NOT NULL THEN
    RAISE EXCEPTION 'an approval''s home project only ever clears' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER approvals_frozen BEFORE UPDATE OR DELETE ON approvals
  FOR EACH ROW EXECUTE FUNCTION approvals_frozen();

GRANT SELECT, INSERT ON approvals TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON approvals TO tatva_worker;
GRANT SELECT ON approvals TO tatva_admin;
