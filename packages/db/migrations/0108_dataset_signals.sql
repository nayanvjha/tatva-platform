-- 0108 Dataset signals (AI3-12 dataset signals and acceptance set,
-- TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md; tables from 42/03 section 3).
--
-- Nothing here is collected without consent (42/03 section 5), and nothing holds a member's words.
--
-- * `content_licences.allowed_eval`: the evaluation purpose next to `allowed_ai_features` and
--   `allowed_ai_training` (42/03 section 3). Off for every existing and new licence.
-- * `design_revisions`: why a version changed, one reason code from 42/03 section 3. Written only
--   when a professional taps a reason on the picker after saving a new version (the tap is the
--   consent for that one answer, `consent_basis = 'item_tap'`, with the version of the words they
--   saw). What each column holds:
--   - `object_kind`, `object_id`: the room designer design (`design_projects.id`) or the canvas
--     (`canvas_documents.id`); `plan` and `redesign` are allowed for later. No foreign key, because
--     the id points at one of several tables; the API checks ownership before it writes.
--   - `from_version`, `to_version`: the version numbers (design_versions.version or
--     canvas_versions.number). A revision is version 2 or later.
--   - `actor_id`, `actor_role`: the professional who saved it (only professionals are asked).
--   - `reason_code`: one of the six codes. 42/03 also names `reason_text`; it is left out on
--     purpose so no free text (and no client's name) enters evaluation data.
--   - `finding_ids`: validator findings this fixed (empty until a screen sends them).
-- * `ai_preference_pairs`: "chose A over B" (42/08 phase plan). When a member keeps one concept of a
--   workspace run, the kept output and each other output of that run. Written by the API inside the
--   keep, only while the member's latest `consents` row for the `ai_evaluation` purpose is a grant
--   (`consent_basis = 'account_consent'`). Only ids are stored.
-- * Withdrawal: a `consents` row that withdraws `ai_evaluation` marks every granted row of that
--   person `withdrawn` (trigger below), so future use stops at once. Rows are otherwise frozen:
--   only granted to withdrawn may change.
-- Personal data: none beyond the person's id. Account erasure deletes the rows (worker J-10), and
-- they cascade with the user, the project and the outputs.
--
-- Additive only. Rollback: DROP TRIGGER consents_dataset_signals_withdraw ON consents; DROP TABLE
-- ai_preference_pairs, design_revisions; DROP FUNCTION dataset_signals_withdraw(),
-- dataset_signals_frozen(); ALTER TABLE content_licences DROP COLUMN allowed_eval.

ALTER TABLE content_licences ADD COLUMN allowed_eval boolean NOT NULL DEFAULT false;

CREATE TABLE design_revisions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  object_kind     text        NOT NULL,
  object_id       uuid        NOT NULL,
  from_version    integer,
  to_version      integer     NOT NULL,
  actor_id        uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_role      text        NOT NULL,
  reason_code     text        NOT NULL,
  finding_ids     text[]      NOT NULL DEFAULT '{}',
  consent_state   text        NOT NULL DEFAULT 'granted',
  consent_basis   text        NOT NULL,
  consent_version text        NOT NULL,
  withdrawn_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT design_revisions_kind_ck CHECK (object_kind IN ('design', 'plan', 'redesign', 'canvas')),
  CONSTRAINT design_revisions_role_ck CHECK (actor_role IN ('professional')),
  CONSTRAINT design_revisions_reason_ck CHECK (
    reason_code IN ('client_request', 'clearance', 'budget', 'style', 'error_fix', 'validator')),
  CONSTRAINT design_revisions_versions_ck CHECK (
    to_version >= 2 AND (from_version IS NULL OR (from_version >= 1 AND from_version < to_version))),
  CONSTRAINT design_revisions_findings_ck CHECK (cardinality(finding_ids) <= 20),
  CONSTRAINT design_revisions_consent_ck CHECK (consent_state IN ('granted', 'withdrawn')),
  CONSTRAINT design_revisions_basis_ck CHECK (consent_basis IN ('item_tap', 'account_consent')),
  CONSTRAINT design_revisions_consent_version_ck CHECK (char_length(consent_version) BETWEEN 1 AND 40),
  CONSTRAINT design_revisions_withdrawn_ck CHECK ((consent_state = 'withdrawn') = (withdrawn_at IS NOT NULL)),
  -- One answer per person per saved version: the first tap stands.
  CONSTRAINT design_revisions_one_uq UNIQUE (object_kind, object_id, to_version, actor_id)
);
CREATE INDEX design_revisions_actor_idx ON design_revisions (actor_id);
CREATE INDEX design_revisions_reason_idx
  ON design_revisions (reason_code, created_at DESC) WHERE consent_state = 'granted';

CREATE TABLE ai_preference_pairs (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id         uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  capability         text        NOT NULL DEFAULT 'room_redesign',
  source             text        NOT NULL DEFAULT 'keep',
  chosen_output_id   uuid        NOT NULL REFERENCES ai_run_outputs(id) ON DELETE CASCADE,
  rejected_output_id uuid        NOT NULL REFERENCES ai_run_outputs(id) ON DELETE CASCADE,
  consent_state      text        NOT NULL DEFAULT 'granted',
  consent_basis      text        NOT NULL DEFAULT 'account_consent',
  consent_version    text        NOT NULL,
  withdrawn_at       timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_preference_pairs_capability_ck CHECK (capability IN ('room_redesign')),
  CONSTRAINT ai_preference_pairs_source_ck CHECK (source IN ('keep')),
  CONSTRAINT ai_preference_pairs_distinct_ck CHECK (chosen_output_id <> rejected_output_id),
  CONSTRAINT ai_preference_pairs_consent_ck CHECK (consent_state IN ('granted', 'withdrawn')),
  CONSTRAINT ai_preference_pairs_basis_ck CHECK (consent_basis IN ('account_consent')),
  CONSTRAINT ai_preference_pairs_consent_version_ck CHECK (char_length(consent_version) BETWEEN 1 AND 40),
  CONSTRAINT ai_preference_pairs_withdrawn_ck CHECK ((consent_state = 'withdrawn') = (withdrawn_at IS NOT NULL)),
  CONSTRAINT ai_preference_pairs_pair_uq UNIQUE (chosen_output_id, rejected_output_id)
);
CREATE INDEX ai_preference_pairs_owner_idx ON ai_preference_pairs (owner_id);
CREATE INDEX ai_preference_pairs_project_idx ON ai_preference_pairs (project_id, created_at DESC);
CREATE INDEX ai_preference_pairs_rejected_idx ON ai_preference_pairs (rejected_output_id);

-- Frozen rows: only consent_state granted -> withdrawn (with withdrawn_at) may change.
CREATE FUNCTION dataset_signals_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.consent_state = 'granted' AND NEW.consent_state = 'withdrawn'
     AND (to_jsonb(NEW) - 'consent_state' - 'withdrawn_at')
       = (to_jsonb(OLD) - 'consent_state' - 'withdrawn_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'dataset signal rows are frozen; only a withdrawal may change them'
    USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER design_revisions_frozen BEFORE UPDATE ON design_revisions
  FOR EACH ROW EXECUTE FUNCTION dataset_signals_frozen();
CREATE TRIGGER ai_preference_pairs_frozen BEFORE UPDATE ON ai_preference_pairs
  FOR EACH ROW EXECUTE FUNCTION dataset_signals_frozen();

-- A withdrawal of the ai_evaluation purpose marks the person's rows withdrawn in the same
-- transaction as the consent row. SECURITY DEFINER so every role that records consents (the API,
-- staff tools, the worker) reaches both tables without a wider grant.
CREATE FUNCTION dataset_signals_withdraw() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.action = 'withdrawn' AND 'ai_evaluation' = ANY (NEW.purposes) THEN
    UPDATE design_revisions SET consent_state = 'withdrawn', withdrawn_at = now()
     WHERE actor_id = NEW.user_id AND consent_state = 'granted';
    UPDATE ai_preference_pairs SET consent_state = 'withdrawn', withdrawn_at = now()
     WHERE owner_id = NEW.user_id AND consent_state = 'granted';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER consents_dataset_signals_withdraw AFTER INSERT ON consents
  FOR EACH ROW EXECUTE FUNCTION dataset_signals_withdraw();

-- The API writes (no update or delete: the trigger withdraws); the worker erases; staff read.
GRANT SELECT, INSERT ON design_revisions, ai_preference_pairs TO tatva_app;
GRANT SELECT, DELETE ON design_revisions, ai_preference_pairs TO tatva_worker;
GRANT SELECT ON design_revisions, ai_preference_pairs TO tatva_admin;
