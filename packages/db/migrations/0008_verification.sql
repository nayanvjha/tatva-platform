-- 0008 verification: migration batch M5 (P7, P7-PLAN §4, D-P7-01).
-- verification_cases and verification_documents as 07-TATVA-MVP-DATABASE v1.1 §3.7.1 and §3.7.2, with the
-- additions the P7 plan made: a second photo per document (`back_file_id`, D-P7-06), the last 4 characters of
-- an ID number for display (`id_number_last4`), `replaced_at`, `slot` (SRS D-14-1), the case-level COA record,
-- `sla_alerted_at` (one NTF-08 per case, D-P7-15), the append-only `verification_events` history (D-P7-32) and
-- the revocation columns on `professionals` (D-P7-13).
-- No KMS on Railway (D-RW-07, D-P7-02): encrypted values are AES-256-GCM sealed by the API with environment keys;
-- `enc_key_version` says which key opens them. The blind index (`id_number_hmac`) uses a separate HMAC key.
-- No row-level security (D-P1-07, MVP-D-104): owners are checked by the services, as for every earlier table.

CREATE TYPE verification_case_kind   AS ENUM ('initial', 're_review');
CREATE TYPE verification_case_status AS ENUM ('pending', 'needs_more', 'verified', 'rejected', 'withdrawn');
CREATE TYPE verification_doc_status  AS ENUM ('pending', 'accepted', 'needs_more', 'rejected');
CREATE TYPE verification_reason_code AS ENUM ('document_unreadable', 'document_expired', 'document_mismatch',
                                              'document_missing', 'document_type_not_accepted',
                                              'registration_not_found', 'reference_unreachable',
                                              'reference_negative', 'duplicate_account', 'other');
CREATE TYPE verification_event_kind  AS ENUM ('submitted', 'resubmitted', 'needs_more', 'verified', 'rejected',
                                              'withdrawn', 'suspended', 'reinstated', 'change_submitted',
                                              'change_verified', 'change_not_approved');
CREATE TYPE coa_check_result         AS ENUM ('match', 'not_found', 'name_mismatch');

-- One reference item (zero-based index, never reordered):
--   {name_enc, phone_enc, phone_last4, enc_key_version, relation, outcome, outcome_note, needs_replacement,
--    contacted_at, contacted_by_staff_id, erased_at}
-- A live item carries its sealed name and phone, the last 4 digits and the key version together. An erased item
-- (final decision, withdrawal or account erasure, D-P7-10) keeps its outcome and holds no contact data.
CREATE FUNCTION verification_refs_valid(refs jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(refs) IS DISTINCT FROM 'array' THEN false
    WHEN jsonb_array_length(refs) > 5 THEN false
    ELSE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(refs) AS r(item)
      WHERE CASE
        WHEN jsonb_typeof(r.item) <> 'object' THEN true
        WHEN coalesce(r.item->>'outcome', '') NOT IN ('pending', 'confirmed', 'not_confirmed', 'unreachable') THEN true
        WHEN coalesce(r.item->>'relation', '') !~ '^.{2,40}$' THEN true
        WHEN r.item->>'outcome_note' IS NOT NULL AND char_length(r.item->>'outcome_note') > 500 THEN true
        WHEN r.item->>'erased_at' IS NULL THEN
          r.item->>'name_enc' IS NULL OR r.item->>'phone_enc' IS NULL OR r.item->>'enc_key_version' IS NULL
          OR coalesce(r.item->>'phone_last4', '') !~ '^[0-9]{4}$'
        ELSE
          r.item->>'name_enc' IS NOT NULL OR r.item->>'phone_enc' IS NOT NULL
          OR r.item->>'phone_last4' IS NOT NULL OR r.item->>'outcome_note' IS NOT NULL
      END)
  END
$$;

CREATE TABLE verification_cases (
  id                      uuid                     PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id         uuid                     NOT NULL REFERENCES professionals(id) ON DELETE RESTRICT,
  kind                    verification_case_kind   NOT NULL DEFAULT 'initial',
  status                  verification_case_status NOT NULL DEFAULT 'pending',
  requirements_version    text                     NOT NULL,
  references_data         jsonb                    NOT NULL DEFAULT '[]',
  proposed_changes        jsonb,
  submitted_at            timestamptz              NOT NULL DEFAULT now(),
  sla_due_at              timestamptz              NOT NULL,
  sla_alerted_at          timestamptz,
  decided_at              timestamptz,
  decided_by_staff_id     uuid                     REFERENCES staff(id) ON DELETE RESTRICT,
  decision_reason_code    verification_reason_code,
  decision_note           text,
  coa_result              coa_check_result,
  coa_checked_on          date,
  coa_checked_by_staff_id uuid                     REFERENCES staff(id) ON DELETE RESTRICT,
  created_at              timestamptz              NOT NULL DEFAULT now(),
  updated_at              timestamptz              NOT NULL DEFAULT now(),
  CONSTRAINT verification_version_ck  CHECK (char_length(requirements_version) BETWEEN 1 AND 40),
  CONSTRAINT verification_decided_ck  CHECK (status IN ('pending', 'withdrawn')
                                             OR (decided_at IS NOT NULL AND decided_by_staff_id IS NOT NULL)),
  CONSTRAINT verification_reason_ck   CHECK (status NOT IN ('rejected', 'needs_more') OR decision_reason_code IS NOT NULL),
  CONSTRAINT verification_rereview_ck CHECK (kind = 'initial' OR proposed_changes IS NOT NULL),
  CONSTRAINT verification_changes_ck  CHECK (proposed_changes IS NULL OR jsonb_typeof(proposed_changes) = 'object'),
  CONSTRAINT verification_refs_ck     CHECK (verification_refs_valid(references_data)),
  CONSTRAINT verification_note_ck     CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  CONSTRAINT verification_coa_ck      CHECK ((coa_result IS NULL) = (coa_checked_on IS NULL)
                                             AND (coa_result IS NULL) = (coa_checked_by_staff_id IS NULL)),
  CONSTRAINT verification_sla_ck      CHECK (sla_due_at > submitted_at)
);

CREATE TABLE verification_documents (
  id                  uuid                     PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id             uuid                     NOT NULL REFERENCES verification_cases(id) ON DELETE CASCADE,
  slot                text                     NOT NULL,
  doc_type            text                     NOT NULL,
  file_id             uuid                     REFERENCES files(id) ON DELETE SET NULL,
  back_file_id        uuid                     REFERENCES files(id) ON DELETE SET NULL,
  id_number_enc       bytea,
  id_number_hmac      bytea,
  id_number_last4     text,
  enc_key_version     smallint,
  status              verification_doc_status  NOT NULL DEFAULT 'pending',
  reason_code         verification_reason_code,
  note                text,
  replaced_at         timestamptz,
  decided_at          timestamptz,
  decided_by_staff_id uuid                     REFERENCES staff(id) ON DELETE RESTRICT,
  created_at          timestamptz              NOT NULL DEFAULT now(),
  updated_at          timestamptz              NOT NULL DEFAULT now(),
  CONSTRAINT vdocs_case_slot_uq UNIQUE (case_id, slot),
  CONSTRAINT vdoc_slot_ck       CHECK (slot ~ '^[a-z][a-z0-9_]{1,39}$' AND doc_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT vdoc_enc_ck        CHECK ((id_number_enc IS NULL) = (id_number_hmac IS NULL)
                                       AND (id_number_enc IS NULL) = (id_number_last4 IS NULL)
                                       AND (id_number_enc IS NULL) = (enc_key_version IS NULL)),
  CONSTRAINT vdoc_enc_shape_ck  CHECK (id_number_enc IS NULL
                                       OR (octet_length(id_number_hmac) = 32
                                           AND char_length(id_number_last4) BETWEEN 1 AND 4
                                           AND enc_key_version >= 1)),
  CONSTRAINT vdoc_back_ck       CHECK (back_file_id IS NULL OR back_file_id IS DISTINCT FROM file_id),
  CONSTRAINT vdoc_reason_ck     CHECK (status NOT IN ('needs_more', 'rejected') OR reason_code IS NOT NULL),
  CONSTRAINT vdoc_decided_ck    CHECK (status = 'pending' OR (decided_at IS NOT NULL AND decided_by_staff_id IS NOT NULL)),
  CONSTRAINT vdoc_note_ck       CHECK (note IS NULL OR char_length(note) <= 1000)
);

-- Append-only history for P-11 and ADM-24 "Previous decisions" (D-P7-32). Owner-readable rows carry no note;
-- the staff id is never shown to the owner. Only the worker deletes, on account erasure.
CREATE TABLE verification_events (
  id              uuid                    PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id uuid                    NOT NULL REFERENCES professionals(id) ON DELETE RESTRICT,
  case_id         uuid                    REFERENCES verification_cases(id) ON DELETE SET NULL,
  kind            verification_event_kind NOT NULL,
  staff_id        uuid                    REFERENCES staff(id) ON DELETE RESTRICT,
  reason_code     text,
  created_at      timestamptz             NOT NULL DEFAULT now(),
  CONSTRAINT vevents_reason_ck CHECK (reason_code IS NULL OR reason_code ~ '^[a-z][a-z_]{1,39}$')
);

-- Revocation (CLI only, MVP-D-119, D-P7-13): when, why and who; set only while verification is suspended.
ALTER TABLE professionals
  ADD COLUMN verification_suspended_at           timestamptz,
  ADD COLUMN verification_suspension_reason_code moderation_reason_code,
  ADD COLUMN verification_suspended_by_staff_id  uuid REFERENCES staff(id) ON DELETE RESTRICT,
  ADD CONSTRAINT professionals_vsuspension_ck CHECK (
    (verification_suspended_at IS NULL) = (verification_suspension_reason_code IS NULL)
    AND (verification_suspended_at IS NULL) = (verification_suspended_by_staff_id IS NULL)
    AND (verification_suspended_at IS NULL OR verification_status = 'suspended'));

-- One open case of either kind per professional (07 §3.7.1, MIG-04).
CREATE UNIQUE INDEX verification_open_uq    ON verification_cases (professional_id) WHERE status IN ('pending', 'needs_more');
CREATE INDEX verification_pro_idx           ON verification_cases (professional_id, submitted_at DESC);
CREATE INDEX verification_queue_idx         ON verification_cases (status, submitted_at);
-- J-08 sweeper: pending cases past their SLA that have not raised NTF-08 yet.
CREATE INDEX verification_sla_idx           ON verification_cases (sla_due_at) WHERE status = 'pending' AND sla_alerted_at IS NULL;
CREATE INDEX vdocs_id_hmac_idx              ON verification_documents (doc_type, id_number_hmac) WHERE id_number_hmac IS NOT NULL;
-- J-15 asks whether a verification upload is referenced, front or back (D-P7-07).
CREATE INDEX vdocs_file_idx                 ON verification_documents (file_id) WHERE file_id IS NOT NULL;
CREATE INDEX vdocs_back_file_idx            ON verification_documents (back_file_id) WHERE back_file_id IS NOT NULL;
CREATE INDEX vevents_pro_idx                ON verification_events (professional_id, created_at);
CREATE INDEX vevents_case_idx               ON verification_events (case_id) WHERE case_id IS NOT NULL;

CREATE TRIGGER verification_cases_set_updated_at     BEFORE UPDATE ON verification_cases     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER verification_documents_set_updated_at BEFORE UPDATE ON verification_documents FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON verification_cases, verification_documents TO tatva_app, tatva_admin, tatva_worker;
GRANT SELECT, INSERT ON verification_events TO tatva_app, tatva_admin;
GRANT SELECT, INSERT, DELETE ON verification_events TO tatva_worker;
