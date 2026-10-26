-- 0018 content operations: phase MB-6 (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/07 sections 5.5, 5.6, 8).
-- * `removal_requests`: takedown cases on the legal clocks (21/07 section 9.3). "Overdue" is derived
--   (`due_at < now() AND status <> 'resolved'`), never stored. `acknowledge_due_at` is the second clock
--   of a rights-holder notice (PROPOSED 24 hours, counsel to confirm).
-- * `removed_fingerprints`: sha256 and pHash of removed content, so J-12 holds a re-upload for staff.
--   Hashes only: no bytes, no names.
-- * Enum values for P10's tables (C-2 of the MB-0 baseline: `reports` and `moderation_actions` exist since
--   0011): `report_target` gains `board`; `moderation_action_type` gains `ideas_exclude` and `ideas_include`
--   for the P14 staff queue. None of the new values is used in this file, so the migrator's one
--   transaction per file is fine (PostgreSQL 12 and later allow ADD VALUE in a transaction; a new value
--   only cannot be used before COMMIT).
-- * `files_phash_idx` (0013, `WHERE phash IS NOT NULL`) already serves the duplicate filter; no new index.

ALTER TYPE report_target ADD VALUE IF NOT EXISTS 'board';
ALTER TYPE moderation_action_type ADD VALUE IF NOT EXISTS 'ideas_exclude';
ALTER TYPE moderation_action_type ADD VALUE IF NOT EXISTS 'ideas_include';

CREATE TYPE removal_target_kind    AS ENUM ('file', 'portfolio_project', 'board');
CREATE TYPE removal_kind           AS ENUM ('government_order', 'ncii', 'rights_holder', 'owner_withdrawal', 'other');
CREATE TYPE removal_request_status AS ENUM ('open', 'acknowledged', 'resolved');
CREATE TYPE removal_resolution     AS ENUM ('removed', 'rejected_with_reason', 'withdrawn');

CREATE TABLE removal_requests (
  id                 uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind        removal_target_kind    NOT NULL,
  target_id          uuid                   NOT NULL,
  kind               removal_kind           NOT NULL,
  reference          text,
  received_at        timestamptz            NOT NULL,
  due_at             timestamptz            NOT NULL,
  acknowledge_due_at timestamptz,
  acknowledged_at    timestamptz,
  resolved_at        timestamptz,
  resolution         removal_resolution,
  resolution_note    text,
  status             removal_request_status NOT NULL DEFAULT 'open',
  staff_id           uuid                   REFERENCES staff(id) ON DELETE RESTRICT,
  created_at         timestamptz            NOT NULL DEFAULT now(),
  CONSTRAINT removal_reference_ck  CHECK (reference IS NULL OR char_length(reference) BETWEEN 1 AND 200),
  CONSTRAINT removal_order_ref_ck  CHECK (kind <> 'government_order' OR reference IS NOT NULL),
  CONSTRAINT removal_due_ck        CHECK (due_at > received_at),
  CONSTRAINT removal_note_ck       CHECK (resolution_note IS NULL OR char_length(resolution_note) BETWEEN 1 AND 1000),
  CONSTRAINT removal_resolved_ck   CHECK ((status = 'resolved') = (resolved_at IS NOT NULL AND resolution IS NOT NULL)),
  CONSTRAINT removal_ack_ck        CHECK (status = 'open' OR acknowledged_at IS NOT NULL),
  CONSTRAINT removal_rejected_ck   CHECK (resolution IS DISTINCT FROM 'rejected_with_reason' OR resolution_note IS NOT NULL)
);
CREATE INDEX removal_requests_queue_idx  ON removal_requests (status, due_at);
CREATE INDEX removal_requests_target_idx ON removal_requests (target_kind, target_id);
-- One open case per target and kind; a repeat notice is the same case (409 REMOVAL_REQUEST_EXISTS).
CREATE UNIQUE INDEX removal_requests_open_uq ON removal_requests (target_kind, target_id, kind)
  WHERE status <> 'resolved';

CREATE TABLE removed_fingerprints (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256             text        NOT NULL,
  phash              bigint,
  removal_request_id uuid        NOT NULL REFERENCES removal_requests(id) ON DELETE RESTRICT,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT removed_fp_sha_ck CHECK (sha256 ~ '^[0-9a-f]{64}$')
);
CREATE INDEX removed_fingerprints_sha_idx   ON removed_fingerprints (sha256);
CREATE INDEX removed_fingerprints_phash_idx ON removed_fingerprints (phash) WHERE phash IS NOT NULL;
CREATE UNIQUE INDEX removed_fingerprints_uq ON removed_fingerprints (removal_request_id, sha256);

GRANT SELECT, INSERT, UPDATE ON removal_requests TO tatva_admin;
GRANT SELECT ON removal_requests TO tatva_worker;
GRANT SELECT, INSERT ON removed_fingerprints TO tatva_admin;
GRANT SELECT ON removed_fingerprints TO tatva_worker;
