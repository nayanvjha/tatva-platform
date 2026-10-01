-- 0003 data requests: second part of migration batch M2 (spec v1.1 §7, P3 day 9).
-- data_requests exactly as 07-TATVA-MVP-DATABASE v1.1 §3.3.3, except export_file_id: the files table
-- arrives with the upload pipeline (P5), so the column exists now and its foreign key is added by the
-- migration that creates files (D-P3-19). Only kind = deletion is written in P3; export is SHOULD (SC-25).

CREATE TYPE data_request_kind       AS ENUM ('deletion', 'export');
CREATE TYPE data_request_status     AS ENUM ('pending', 'requested', 'processing', 'ready', 'completed',
                                             'cancelled', 'expired', 'failed', 'exception');
CREATE TYPE data_request_resolution AS ENUM ('resume', 'legal_hold', 'cancelled', 'completed_manually',
                                             'regenerated');

CREATE TABLE data_requests (
  id                   uuid                    PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid                    NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind                 data_request_kind       NOT NULL,
  status               data_request_status     NOT NULL,
  requested_at         timestamptz             NOT NULL DEFAULT now(),
  execute_after        timestamptz,
  started_at           timestamptz,
  completed_at         timestamptz,
  cancelled_at         timestamptz,
  export_file_id       uuid,
  ready_at             timestamptz,
  expires_at           timestamptz,
  failure_code         text,
  exception_note       text,
  resolution           data_request_resolution,
  resolution_note      text,
  resolved_at          timestamptz,
  resolved_by_staff_id uuid                    REFERENCES staff(id) ON DELETE RESTRICT,
  created_at           timestamptz             NOT NULL DEFAULT now(),
  updated_at           timestamptz             NOT NULL DEFAULT now(),
  CONSTRAINT data_requests_status_kind_ck CHECK (
       (kind = 'deletion' AND status IN ('pending', 'processing', 'completed', 'cancelled', 'exception'))
    OR (kind = 'export'   AND status IN ('requested', 'processing', 'ready', 'expired', 'failed'))),
  CONSTRAINT data_requests_deletion_ck  CHECK (kind <> 'deletion' OR (execute_after IS NOT NULL AND execute_after > requested_at AND export_file_id IS NULL)),
  CONSTRAINT data_requests_export_ck    CHECK (kind <> 'export' OR execute_after IS NULL),
  CONSTRAINT data_requests_completed_ck CHECK (status <> 'completed' OR completed_at IS NOT NULL),
  CONSTRAINT data_requests_cancelled_ck CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL),
  CONSTRAINT data_requests_exception_ck CHECK (status <> 'exception' OR exception_note IS NOT NULL),
  CONSTRAINT data_requests_ready_ck     CHECK (status <> 'ready' OR (export_file_id IS NOT NULL AND ready_at IS NOT NULL AND expires_at IS NOT NULL)),
  CONSTRAINT data_requests_resolution_ck CHECK ((resolution IS NULL) = (resolved_at IS NULL) AND (resolution IS NULL) = (resolved_by_staff_id IS NULL)
                                           AND (resolution IS NULL OR resolution_note IS NOT NULL))
);

CREATE UNIQUE INDEX data_requests_open_uq ON data_requests (user_id, kind) WHERE status IN ('pending', 'requested', 'processing');
CREATE INDEX data_requests_due_idx        ON data_requests (execute_after) WHERE kind = 'deletion' AND status = 'pending';
CREATE INDEX data_requests_queue_idx      ON data_requests (kind, status, requested_at);
CREATE INDEX data_requests_user_idx       ON data_requests (user_id, requested_at DESC);

CREATE TRIGGER data_requests_set_updated_at BEFORE UPDATE ON data_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON data_requests TO tatva_app, tatva_admin, tatva_worker;
