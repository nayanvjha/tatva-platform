-- 0111 physical sample approval (Scenario 2 W3.02). A specification line (0110) becomes binding only
-- after the homeowner approves a photo of the real sample. The decision itself is one row in the
-- shared `approvals` record (0093): subject_kind `sample`, scope `material`, subject_id the sample.
--
-- * `spec_samples`: one sample request of a line, append-only. The record fields (photo, recorder,
--   time, note, batch reference, the content hash of the line at recording) are set once, from null,
--   and never change. A new recording after a rejection is a new row. A sample is never deleted
--   while its plan exists (the trigger checks the plan, as 0090 does for plan versions).
-- * Erasure (as 0110, D-S2-3101; this deviates from the prompt's RESTRICT, D-S2-3201): a homeowner's
--   erasure deletes their plans whole, so lines and samples go with the plan (CASCADE, allowed by the
--   trigger once the plan row is gone). The person links are SET NULL so another member's erasure
--   never blocks; the photo link is SET NULL so J-15 can purge an erased recorder's files. The
--   trigger allows exactly these three fields to clear to null. The approvals rows stay (0093).
-- * `reject_reason` may be set once on a recorded sample (the rejection's reason).
-- * `plan_id` is kept on the row so the trigger can tell a plan deletion from a line removal.
-- * `spec_sample` file purpose: a private photo taken by the recorder, never moderated, never sent
--   to Tatva AI (D-RW-01). ALTER TYPE ADD VALUE cannot be used in this same transaction, so nothing
--   here names it.
-- * `approvals` takes `sample` as a subject kind and `material` as a scope.
--
-- Rollback (forward-only migrator): a later migration drops `spec_samples`, its trigger and
-- function, and puts the two approvals checks back without `sample` and `material` once no such
-- row exists. The `spec_sample` enum value cannot be removed by ALTER TYPE and stays unused.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'spec_sample';

ALTER TABLE approvals DROP CONSTRAINT approvals_kind_ck;
ALTER TABLE approvals ADD CONSTRAINT approvals_kind_ck
  CHECK (subject_kind IN ('estimate', 'plan_quote', 'execution', 'redesign', 'plan_version', 'design_version',
                          'drawing_issue', 'sample'));
ALTER TABLE approvals DROP CONSTRAINT approvals_scope_ck;
ALTER TABLE approvals ADD CONSTRAINT approvals_scope_ck
  CHECK (scope IN ('commercial', 'design', 'execution', 'material'));

CREATE TABLE spec_samples (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id      uuid        NOT NULL REFERENCES spec_items(id) ON DELETE CASCADE,
  plan_id      uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  requested_by uuid        REFERENCES users(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  file_id      uuid        REFERENCES files(id) ON DELETE SET NULL,
  recorded_by  uuid        REFERENCES users(id) ON DELETE SET NULL,
  recorded_at  timestamptz,
  note         text,
  batch_ref    text,
  content_hash text,
  -- The homeowner's reason for a rejection, set once (the decision itself is the approvals row; a
  -- reason is free text, so it stays here, where the plan's erasure reaches it, not in approvals).
  reject_reason text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spec_samples_note_ck  CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 300),
  CONSTRAINT spec_samples_batch_ck CHECK (batch_ref IS NULL OR char_length(batch_ref) BETWEEN 1 AND 60),
  CONSTRAINT spec_samples_reason_ck CHECK (reject_reason IS NULL
                                           OR (recorded_at IS NOT NULL AND char_length(reject_reason) BETWEEN 3 AND 300)),
  CONSTRAINT spec_samples_hash_ck  CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$'),
  -- Recorded means a time and a hash; the photo and recorder may later clear on erasure.
  CONSTRAINT spec_samples_recorded_ck CHECK ((recorded_at IS NULL) = (content_hash IS NULL))
);
CREATE INDEX spec_samples_line_idx ON spec_samples (line_id, created_at DESC);
CREATE INDEX spec_samples_plan_idx ON spec_samples (plan_id);
CREATE INDEX spec_samples_file_idx ON spec_samples (file_id) WHERE file_id IS NOT NULL;
-- At most one sample of a line waits for its photo.
CREATE UNIQUE INDEX spec_samples_open_uq ON spec_samples (line_id) WHERE recorded_at IS NULL;

CREATE FUNCTION spec_samples_write_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM home_plans p WHERE p.id = OLD.plan_id) THEN
      RAISE EXCEPTION 'spec_samples_frozen: a sample is deleted only with its plan'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.id, NEW.line_id, NEW.plan_id, NEW.requested_at, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.line_id, OLD.plan_id, OLD.requested_at, OLD.created_at) THEN
    RAISE EXCEPTION 'spec_samples_frozen: a sample request never changes' USING ERRCODE = 'check_violation';
  END IF;
  -- The three links may clear to null (erasure and file purge) and never change otherwise.
  IF NEW.requested_by IS DISTINCT FROM OLD.requested_by AND NEW.requested_by IS NOT NULL THEN
    RAISE EXCEPTION 'spec_samples_frozen: the requester only ever clears' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.recorded_at IS NULL THEN
    -- Recording: every record field set once, from null.
    IF NEW.recorded_at IS NOT NULL AND (NEW.file_id IS NULL OR NEW.recorded_by IS NULL) THEN
      RAISE EXCEPTION 'spec_samples_frozen: a recording needs its photo and recorder' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.recorded_at IS NULL AND (NEW.file_id, NEW.recorded_by, NEW.note, NEW.batch_ref, NEW.content_hash,
                                    NEW.reject_reason)
       IS DISTINCT FROM (OLD.file_id, OLD.recorded_by, OLD.note, OLD.batch_ref, OLD.content_hash,
                         OLD.reject_reason) THEN
      RAISE EXCEPTION 'spec_samples_frozen: record fields are set together' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.recorded_at, NEW.note, NEW.batch_ref, NEW.content_hash)
     IS DISTINCT FROM (OLD.recorded_at, OLD.note, OLD.batch_ref, OLD.content_hash)
     OR (NEW.file_id IS DISTINCT FROM OLD.file_id AND NEW.file_id IS NOT NULL)
     OR (NEW.recorded_by IS DISTINCT FROM OLD.recorded_by AND NEW.recorded_by IS NOT NULL)
     OR (NEW.reject_reason IS DISTINCT FROM OLD.reject_reason AND OLD.reject_reason IS NOT NULL) THEN
    RAISE EXCEPTION 'spec_samples_frozen: a recorded sample never changes; record a new one'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER spec_samples_write_once BEFORE UPDATE OR DELETE ON spec_samples
  FOR EACH ROW EXECUTE FUNCTION spec_samples_write_once();

GRANT SELECT, INSERT, UPDATE ON spec_samples TO tatva_app;
GRANT SELECT ON spec_samples TO tatva_worker;
-- J-10 erasure clears the person links on another member's plan.
GRANT UPDATE (requested_by, recorded_by) ON spec_samples TO tatva_worker;
GRANT SELECT ON spec_samples TO tatva_admin;
