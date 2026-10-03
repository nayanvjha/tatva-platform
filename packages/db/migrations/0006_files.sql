-- 0006 files: migration batch M4 (spec v1.1 §7, P5).
-- files exactly as 07-TATVA-MVP-DATABASE v1.1 §3.6.1, and the two foreign keys that waited for it:
-- data_requests.export_file_id (D-P3-19) and professionals.cover_file_id (D-P4-01).

CREATE TYPE file_purpose      AS ENUM ('cover', 'portfolio', 'verification', 'message', 'data_export');
CREATE TYPE file_visibility   AS ENUM ('public', 'private');
CREATE TYPE scan_status       AS ENUM ('pending', 'clean', 'blocked');
CREATE TYPE moderation_status AS ENUM ('pending', 'approved', 'flagged', 'removed', 'not_applicable');

CREATE TABLE files (
  id                  uuid              PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id       uuid              NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  purpose             file_purpose      NOT NULL,
  visibility          file_visibility   NOT NULL DEFAULT 'private',
  storage_key         text              NOT NULL,
  mime                text              NOT NULL,
  sniffed_mime        text,
  size_bytes          integer           NOT NULL,
  width               integer,
  height              integer,
  sha256              text,
  variants            jsonb             NOT NULL DEFAULT '{}'::jsonb,
  scan_status         scan_status       NOT NULL DEFAULT 'pending',
  moderation_status   moderation_status NOT NULL DEFAULT 'pending',
  exif_stripped       boolean           NOT NULL DEFAULT false,
  upload_completed_at timestamptz,
  created_at          timestamptz       NOT NULL DEFAULT now(),
  updated_at          timestamptz       NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  CONSTRAINT files_storage_key_uq   UNIQUE (storage_key),
  CONSTRAINT files_size_ck          CHECK (size_bytes > 0 AND size_bytes <= 15728640),
  CONSTRAINT files_sha256_ck        CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT files_private_ck       CHECK (purpose NOT IN ('verification', 'message', 'data_export') OR visibility = 'private'),
  CONSTRAINT files_public_clean_ck  CHECK (visibility = 'private' OR (scan_status = 'clean' AND moderation_status = 'approved' AND exif_stripped)),
  CONSTRAINT files_not_moderated_ck CHECK (moderation_status <> 'not_applicable' OR purpose IN ('verification', 'message', 'data_export'))
);

CREATE INDEX files_owner_idx        ON files (owner_user_id, created_at DESC);
CREATE INDEX files_pending_scan_idx ON files (created_at) WHERE scan_status = 'pending' OR moderation_status IN ('pending', 'flagged');
CREATE INDEX files_sha256_idx       ON files (sha256) WHERE sha256 IS NOT NULL;

CREATE TRIGGER files_set_updated_at BEFORE UPDATE ON files FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE professionals
  ADD CONSTRAINT professionals_cover_file_id_fkey FOREIGN KEY (cover_file_id) REFERENCES files(id) ON DELETE SET NULL;
ALTER TABLE data_requests
  ADD CONSTRAINT data_requests_export_file_id_fkey FOREIGN KEY (export_file_id) REFERENCES files(id) ON DELETE SET NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON files TO tatva_app, tatva_admin, tatva_worker;
