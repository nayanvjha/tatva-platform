-- 0107 Engineering validation records and scoped approvals (AI3-10,
-- TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md; tables from 42/05 section 6).
--
-- * `validation_methods`: the methods library. One row per method and version (`beam.ss.udl` 1 and
--   the others, seed 107). `status` is `draft` until an engineer approves it (D-AI2-08, not
--   decided); an `approved` row must name who approved it and when. No route promotes a method.
--   `approved_by` is a user id with no foreign key, so erasing that person never blocks on a method.
-- * `validation_records`: one append-only row per check a validate call ran on a workspace project:
--   the subject (the room made from the project, one of its pieces, a furniture spec or an item
--   the member typed) and its version, the layer (3 rules, 4 calculations), the method and its
--   version, the code version, the inputs, where each input came from, the result and the status
--   (`pass`, `fail`, `incomplete`). The database refuses a `pass` with a missing input or an input
--   that is only an estimate or a Tatva AI proposal. Rows are never updated; they go with the
--   project or the person (account erasure, worker J-10). Personal data: the member's typed sizes.
-- * `approvals` (W0.04, migration 0093) gains three columns for a professional's design approval
--   (42/03 section 3 `design_approvals`, built here instead of a second approvals table):
--   - `design_scope`: how far the approval reaches (aesthetic, dimensional, structural,
--     construction); only on a professional's `design_version` row of scope `design`;
--   - `credential_ref`: the staff-checked credential the API read (never typed by a person);
--   - `validation_record_ids`: the records of that version the professional read (no foreign key:
--     records are erasable and approvals are frozen).
--   A `structural` or `construction` row must carry a credential and at least one record. Those two
--   scopes are what AI3-02's `deriveDesignStatus` needs for `approved_for_production`, so no design
--   reaches that status without such a row. The freeze trigger is replaced to freeze the new
--   columns too.
--
-- Additive; the approvals freeze function is replaced. Rollback: DROP the two tables; ALTER TABLE approvals
-- DROP the three columns and their checks; put the 0093 body of approvals_frozen() back.

CREATE TABLE validation_methods (
  id          text        NOT NULL,
  version     text        NOT NULL,
  title       text        NOT NULL,
  layer       integer     NOT NULL,
  description text        NOT NULL,
  limits      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  sources     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  status      text        NOT NULL DEFAULT 'draft',
  approved_by uuid,
  approved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version),
  CONSTRAINT validation_methods_id_ck     CHECK (id ~ '^[a-z][a-z0-9_.]{1,59}$' AND char_length(version) BETWEEN 1 AND 20),
  CONSTRAINT validation_methods_layer_ck  CHECK (layer BETWEEN 2 AND 5),
  CONSTRAINT validation_methods_status_ck CHECK (status IN ('draft', 'approved', 'retired')),
  CONSTRAINT validation_methods_json_ck   CHECK (jsonb_typeof(limits) = 'object' AND jsonb_typeof(sources) = 'array'),
  -- An approved method names who approved it and when (42/05 section 2 layer 4).
  CONSTRAINT validation_methods_approved_ck CHECK (
    status <> 'approved' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);

CREATE TABLE validation_records (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id        uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id      uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  run_id          uuid        NOT NULL,
  subject_kind    text        NOT NULL,
  subject_id      uuid,
  subject_ref     text,
  subject_label   text        NOT NULL,
  subject_version integer,
  layer           integer     NOT NULL,
  method_id       text        NOT NULL,
  method_version  text        NOT NULL,
  code_version    text        NOT NULL,
  inputs          jsonb       NOT NULL,
  input_sources   jsonb       NOT NULL,
  missing         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  result          jsonb       NOT NULL,
  status          text        NOT NULL,
  needs_engineer  boolean     NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (method_id, method_version) REFERENCES validation_methods (id, version) ON DELETE RESTRICT,
  CONSTRAINT validation_records_kind_ck    CHECK (subject_kind IN ('room', 'room_piece', 'furniture_spec', 'member_item')),
  CONSTRAINT validation_records_layer_ck   CHECK (layer BETWEEN 2 AND 5),
  CONSTRAINT validation_records_status_ck  CHECK (status IN ('pass', 'fail', 'incomplete')),
  CONSTRAINT validation_records_text_ck    CHECK (char_length(subject_label) BETWEEN 1 AND 80
                                                  AND (subject_ref IS NULL OR char_length(subject_ref) <= 80)
                                                  AND char_length(code_version) BETWEEN 1 AND 60),
  CONSTRAINT validation_records_version_ck CHECK (subject_version IS NULL OR subject_version >= 0),
  CONSTRAINT validation_records_json_ck    CHECK (
    jsonb_typeof(inputs) = 'array' AND jsonb_typeof(input_sources) = 'array'
    AND jsonb_typeof(missing) = 'array' AND jsonb_typeof(result) = 'object'
    AND pg_column_size(inputs) + pg_column_size(input_sources) + pg_column_size(result) <= 32768),
  -- A pass has every input present and sourced: nothing missing, no estimate, no Tatva AI proposal.
  CONSTRAINT validation_records_pass_ck    CHECK (
    status <> 'pass' OR (
      missing = '[]'::jsonb
      AND NOT jsonb_path_exists(input_sources,
            '$[*] ? (@.source == null || @.source == "estimate" || @.source == "proposal")')))
);
CREATE INDEX validation_records_project_idx ON validation_records (project_id, created_at DESC, id DESC);
CREATE INDEX validation_records_run_idx ON validation_records (run_id);
CREATE INDEX validation_records_owner_idx ON validation_records (owner_id);
CREATE INDEX validation_records_subject_idx ON validation_records (subject_id, subject_version)
  WHERE subject_id IS NOT NULL;

CREATE FUNCTION validation_records_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'validation records are never changed' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER validation_records_frozen BEFORE UPDATE ON validation_records
  FOR EACH ROW EXECUTE FUNCTION validation_records_frozen();

-- The scoped professional approval, on the one approvals table.
ALTER TABLE approvals
  ADD COLUMN design_scope          text,
  ADD COLUMN credential_ref        text,
  ADD COLUMN validation_record_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE approvals ADD CONSTRAINT approvals_design_scope_ck CHECK (
  design_scope IS NULL OR (
    design_scope IN ('aesthetic', 'dimensional', 'structural', 'construction')
    AND subject_kind = 'design_version' AND scope = 'design' AND approver_role = 'professional'));
ALTER TABLE approvals ADD CONSTRAINT approvals_credential_ck CHECK (
  credential_ref IS NULL OR char_length(credential_ref) BETWEEN 1 AND 120);
ALTER TABLE approvals ADD CONSTRAINT approvals_records_ck CHECK (
  cardinality(validation_record_ids) <= 50);
-- The production scopes: a staff-checked credential and the check records it rests on.
ALTER TABLE approvals ADD CONSTRAINT approvals_production_ck CHECK (
  design_scope IS NULL OR design_scope NOT IN ('structural', 'construction')
  OR (credential_ref IS NOT NULL AND cardinality(validation_record_ids) >= 1));

CREATE OR REPLACE FUNCTION approvals_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'approvals rows are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.subject_kind, NEW.subject_id, NEW.subject_version, NEW.subject_ref_id, NEW.scope,
      NEW.decision, NEW.approver_user_id, NEW.approver_role, NEW.wording_version, NEW.wording,
      NEW.content_hash, NEW.pins, NEW.supersedes_id, NEW.backfilled, NEW.decided_at,
      NEW.design_scope, NEW.credential_ref, NEW.validation_record_ids)
     IS DISTINCT FROM
     (OLD.id, OLD.subject_kind, OLD.subject_id, OLD.subject_version, OLD.subject_ref_id, OLD.scope,
      OLD.decision, OLD.approver_user_id, OLD.approver_role, OLD.wording_version, OLD.wording,
      OLD.content_hash, OLD.pins, OLD.supersedes_id, OLD.backfilled, OLD.decided_at,
      OLD.design_scope, OLD.credential_ref, OLD.validation_record_ids)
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

-- The API reads methods, writes and reads records; the worker erases records; staff read both.
GRANT SELECT ON validation_methods TO tatva_app;
GRANT SELECT ON validation_methods TO tatva_worker;
GRANT SELECT ON validation_methods TO tatva_admin;
GRANT SELECT, INSERT ON validation_records TO tatva_app;
GRANT SELECT, DELETE ON validation_records TO tatva_worker;
GRANT SELECT ON validation_records TO tatva_admin;
