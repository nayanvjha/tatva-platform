-- 0060 catalogue ingestion (EC-005, TATVA-DOCS/36 Prompt 005). Builds on 0059 (sources with
-- written permission). D-EC-05 (decided, delegated 21 Nov 2026): import only from a source whose
-- permission on file allows that use; nothing is scraped from a website without permission; no fake
-- products. Every imported product lands in the review queue (0059 default `in_review`); nothing
-- here publishes.
--
-- What this adds:
-- * `catalogue_source_permissions.allow_server_fetch`: a separate use, "Tatva's server may fetch the
--   supplier's feed and product photos from the supplier's own web address". Off by default and for
--   every existing record. The 0059 guard is replaced so the new column is never edited either.
-- * `catalogue_sources.fetch_base_url` (the only web address the server may fetch from for this
--   source, https) and `fetch_per_hour` (the per-source fetch limit).
-- * `catalogue_variants.size_provenance` gains `supplier_stated`: a size the supplier's sheet states
--   (with the sheet, import and row as its evidence). It never counts as "Verified" (D-EC-0402).
-- * `catalogue_ingest_jobs`: one import (a supplier sheet, CSV or Excel, or a permitted feed), its
--   field mapping, state, counts and error. The uploaded sheet is kept in `payload` until a real run
--   completes, so a failed run can be retried, then cleared.
-- * `catalogue_ingest_rows`: the per-row report (ok, warning, error, duplicate) with field, code and
--   a plain message for each problem.
-- * `catalogue_ingest_images`: each product photo address found by an import, and what happened to
--   it (fetched, reused as a duplicate, refused with the reason, failed, waiting for the limit).
-- * `catalogue_source_fetches`: one row per server fetch for a source (the per-hour limit counts
--   these).
-- * `catalogue_field_provenance`: where each field of a product or size came from (source, import,
--   row, column, and whether it was read as written, parsed or guessed).
-- * `catalogue_prices.ingest_job_id`: the import a price came from.
--
-- Staff data only: no member reads any of these tables (no `tatva_app` grant), and none holds a
-- person's contact details.
--
-- Rollback strategy (the migrator is forward-only): a later migration reverses this one in this
-- order, losing only the rows these tables hold:
--   DROP TABLE catalogue_field_provenance, catalogue_source_fetches, catalogue_ingest_images,
--     catalogue_ingest_rows;
--   ALTER TABLE catalogue_prices DROP COLUMN ingest_job_id;
--   DROP TABLE catalogue_ingest_jobs;
--   UPDATE catalogue_variants SET size_provenance = 'demo_template' WHERE size_provenance =
--     'supplier_stated' (only after review), then restore the 0050 check;
--   ALTER TABLE catalogue_sources DROP COLUMN fetch_base_url, DROP COLUMN fetch_per_hour;
--   restore the 0059 guard, then ALTER TABLE catalogue_source_permissions DROP COLUMN
--     allow_server_fetch.

ALTER TABLE catalogue_source_permissions
  ADD COLUMN allow_server_fetch boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION catalogue_permissions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'a revoked catalogue permission is never changed';
  END IF;
  IF (NEW.source_id, NEW.granted_by_name, NEW.granted_by_role, NEW.granted_on, NEW.evidence_ref,
      NEW.evidence_file_id, NEW.allow_display, NEW.allow_download, NEW.allow_transform,
      NEW.allow_commercial, NEW.allow_ai_training, NEW.allow_server_fetch, NEW.attribution_text,
      NEW.expires_on, NEW.removal_terms, NEW.recorded_by_staff, NEW.created_at)
     IS DISTINCT FROM
     (OLD.source_id, OLD.granted_by_name, OLD.granted_by_role, OLD.granted_on, OLD.evidence_ref,
      OLD.evidence_file_id, OLD.allow_display, OLD.allow_download, OLD.allow_transform,
      OLD.allow_commercial, OLD.allow_ai_training, OLD.allow_server_fetch, OLD.attribution_text,
      OLD.expires_on, OLD.removal_terms, OLD.recorded_by_staff, OLD.created_at) THEN
    RAISE EXCEPTION 'a catalogue permission is never edited; record a new one and revoke the old';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE catalogue_sources
  ADD COLUMN fetch_base_url text,
  ADD COLUMN fetch_per_hour integer NOT NULL DEFAULT 60,
  -- https only, a host and a path that ends in "/", no user, query or fragment.
  ADD CONSTRAINT catalogue_sources_fetch_url_ck CHECK (fetch_base_url IS NULL OR (
    char_length(fetch_base_url) <= 300
    AND fetch_base_url ~ '^https://[a-z0-9.-]+(:[0-9]{2,5})?/([A-Za-z0-9._~%/-]*/)?$')),
  ADD CONSTRAINT catalogue_sources_fetch_never_ck CHECK (fetch_base_url IS NULL
    OR lower(fetch_base_url) !~ '(pinterest|instagram|houzz)'),
  ADD CONSTRAINT catalogue_sources_fetch_rate_ck CHECK (fetch_per_hour BETWEEN 1 AND 3600);

ALTER TABLE catalogue_variants DROP CONSTRAINT catalogue_variants_prov_ck;
ALTER TABLE catalogue_variants ADD CONSTRAINT catalogue_variants_prov_ck
  CHECK (size_provenance IN ('demo_template', 'manufacturer_confirmed', 'supplier_stated'));

CREATE TABLE catalogue_ingest_jobs (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id          uuid        NOT NULL REFERENCES catalogue_sources(id) ON DELETE RESTRICT,
  kind               text        NOT NULL,
  format             text,
  file_name          text,
  feed_url           text,
  content_sha256     text,
  payload            bytea,
  mapping            jsonb       NOT NULL DEFAULT '{}',
  price_city         text,
  price_observed_on  date,
  dry_run            boolean     NOT NULL DEFAULT false,
  status             text        NOT NULL DEFAULT 'queued',
  attempts           integer     NOT NULL DEFAULT 0,
  headers            text[]      NOT NULL DEFAULT '{}',
  rows_total         integer     NOT NULL DEFAULT 0,
  rows_ok            integer     NOT NULL DEFAULT 0,
  rows_warned        integer     NOT NULL DEFAULT 0,
  rows_failed        integer     NOT NULL DEFAULT 0,
  rows_duplicate     integer     NOT NULL DEFAULT 0,
  products_created   integer     NOT NULL DEFAULT 0,
  variants_created   integer     NOT NULL DEFAULT 0,
  prices_added       integer     NOT NULL DEFAULT 0,
  error_code         text,
  error_detail       text,
  created_by_staff   uuid        REFERENCES staff(id) ON DELETE SET NULL,
  reason             text        NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz,
  finished_at        timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_ingest_kind_ck     CHECK (kind IN ('sheet', 'feed')),
  CONSTRAINT catalogue_ingest_format_ck   CHECK (format IS NULL OR format IN ('csv', 'xlsx', 'json')),
  CONSTRAINT catalogue_ingest_shape_ck    CHECK (
    (kind = 'sheet' AND file_name IS NOT NULL AND feed_url IS NULL AND format IS NOT NULL)
    OR (kind = 'feed' AND feed_url IS NOT NULL AND file_name IS NULL)),
  CONSTRAINT catalogue_ingest_file_ck     CHECK (file_name IS NULL OR char_length(file_name) BETWEEN 1 AND 200),
  CONSTRAINT catalogue_ingest_feed_ck     CHECK (feed_url IS NULL OR (char_length(feed_url) <= 500 AND feed_url ~ '^https://')),
  CONSTRAINT catalogue_ingest_sha_ck      CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  -- At most 8 MiB of sheet is ever held (the API cap is lower, from `limits.catalogue_import`).
  CONSTRAINT catalogue_ingest_payload_ck  CHECK (payload IS NULL OR octet_length(payload) <= 8388608),
  CONSTRAINT catalogue_ingest_mapping_ck  CHECK (jsonb_typeof(mapping) = 'object'),
  CONSTRAINT catalogue_ingest_city_ck     CHECK (price_city IS NULL OR price_city ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  CONSTRAINT catalogue_ingest_status_ck   CHECK (status IN ('queued', 'running', 'waiting_rate_limit',
                                                            'completed', 'failed', 'cancelled')),
  CONSTRAINT catalogue_ingest_error_ck    CHECK (error_code IS NULL OR error_code ~ '^[A-Z_]{3,40}$'),
  CONSTRAINT catalogue_ingest_detail_ck   CHECK (error_detail IS NULL OR char_length(error_detail) <= 500),
  CONSTRAINT catalogue_ingest_failed_ck   CHECK (status <> 'failed' OR error_code IS NOT NULL),
  CONSTRAINT catalogue_ingest_reason_ck   CHECK (char_length(reason) BETWEEN 1 AND 500),
  CONSTRAINT catalogue_ingest_counts_ck   CHECK (rows_total >= 0 AND rows_ok >= 0 AND rows_warned >= 0
    AND rows_failed >= 0 AND rows_duplicate >= 0 AND products_created >= 0
    AND variants_created >= 0 AND prices_added >= 0 AND attempts >= 0),
  CONSTRAINT catalogue_ingest_headers_ck  CHECK (cardinality(headers) <= 80)
);
CREATE TRIGGER catalogue_ingest_jobs_set_updated_at BEFORE UPDATE ON catalogue_ingest_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX catalogue_ingest_jobs_created_idx ON catalogue_ingest_jobs (created_at DESC, id DESC);
CREATE INDEX catalogue_ingest_jobs_source_idx ON catalogue_ingest_jobs (source_id, created_at DESC);

CREATE TABLE catalogue_ingest_rows (
  job_id              uuid        NOT NULL REFERENCES catalogue_ingest_jobs(id) ON DELETE CASCADE,
  row_no              integer     NOT NULL,
  outcome             text        NOT NULL,
  product_id          uuid        REFERENCES catalogue_products(id) ON DELETE SET NULL,
  matched_product_id  uuid        REFERENCES catalogue_products(id) ON DELETE SET NULL,
  product_name        text,
  messages            jsonb       NOT NULL DEFAULT '[]',
  created_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, row_no),
  CONSTRAINT catalogue_ingest_rows_no_ck       CHECK (row_no >= 1),
  CONSTRAINT catalogue_ingest_rows_outcome_ck  CHECK (outcome IN ('ok', 'warning', 'error', 'duplicate')),
  CONSTRAINT catalogue_ingest_rows_name_ck     CHECK (product_name IS NULL OR char_length(product_name) <= 120),
  CONSTRAINT catalogue_ingest_rows_messages_ck CHECK (jsonb_typeof(messages) = 'array')
);

CREATE TABLE catalogue_ingest_images (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id         uuid        NOT NULL REFERENCES catalogue_ingest_jobs(id) ON DELETE CASCADE,
  row_no         integer     NOT NULL,
  product_id     uuid        REFERENCES catalogue_products(id) ON DELETE CASCADE,
  url            text        NOT NULL,
  status         text        NOT NULL,
  reason         text,
  file_id        uuid        REFERENCES files(id) ON DELETE SET NULL,
  permission_id  uuid        REFERENCES catalogue_source_permissions(id) ON DELETE RESTRICT,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_ingest_images_url_ck    CHECK (char_length(url) BETWEEN 1 AND 500),
  CONSTRAINT catalogue_ingest_images_status_ck CHECK (status IN ('pending', 'stored', 'duplicate',
                                                                 'refused', 'failed', 'skipped')),
  CONSTRAINT catalogue_ingest_images_reason_ck CHECK (reason IS NULL OR reason ~ '^[A-Z_]{3,40}$'),
  CONSTRAINT catalogue_ingest_images_file_ck   CHECK (status NOT IN ('stored', 'duplicate') OR file_id IS NOT NULL)
);
CREATE TRIGGER catalogue_ingest_images_set_updated_at BEFORE UPDATE ON catalogue_ingest_images
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX catalogue_ingest_images_job_idx ON catalogue_ingest_images (job_id, status);

CREATE TABLE catalogue_source_fetches (
  id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id    uuid        NOT NULL REFERENCES catalogue_sources(id) ON DELETE CASCADE,
  job_id       uuid        REFERENCES catalogue_ingest_jobs(id) ON DELETE SET NULL,
  kind         text        NOT NULL,
  ok           boolean     NOT NULL,
  http_status  integer,
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_fetches_kind_ck   CHECK (kind IN ('feed', 'image')),
  CONSTRAINT catalogue_fetches_status_ck CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599)
);
CREATE INDEX catalogue_fetches_source_idx ON catalogue_source_fetches (source_id, fetched_at DESC);

CREATE TABLE catalogue_field_provenance (
  id             bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id     uuid        NOT NULL REFERENCES catalogue_products(id) ON DELETE CASCADE,
  variant_id     uuid        REFERENCES catalogue_variants(id) ON DELETE CASCADE,
  field          text        NOT NULL,
  source_id      uuid        NOT NULL REFERENCES catalogue_sources(id) ON DELETE RESTRICT,
  job_id         uuid        REFERENCES catalogue_ingest_jobs(id) ON DELETE SET NULL,
  row_no         integer,
  source_column  text,
  raw_value      text,
  how            text        NOT NULL,
  recorded_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_provenance_field_ck  CHECK (field ~ '^[a-z_]{2,40}$'),
  CONSTRAINT catalogue_provenance_column_ck CHECK (source_column IS NULL OR char_length(source_column) <= 120),
  CONSTRAINT catalogue_provenance_raw_ck    CHECK (raw_value IS NULL OR char_length(raw_value) <= 200),
  CONSTRAINT catalogue_provenance_how_ck    CHECK (how IN ('as_written', 'parsed', 'guessed', 'default', 'generated'))
);
CREATE UNIQUE INDEX catalogue_provenance_field_uq
  ON catalogue_field_provenance (product_id, variant_id, field) NULLS NOT DISTINCT;

ALTER TABLE catalogue_prices
  ADD COLUMN ingest_job_id uuid REFERENCES catalogue_ingest_jobs(id) ON DELETE SET NULL;

-- Grants: staff read and write as `tatva_admin`; the worker writes as `tatva_worker`. Fetch rows
-- and provenance are records (no DELETE). Row reports are replaced on a retry (DELETE).
GRANT SELECT, INSERT, UPDATE ON catalogue_ingest_jobs, catalogue_ingest_images TO tatva_admin, tatva_worker;
GRANT SELECT, INSERT, DELETE ON catalogue_ingest_rows TO tatva_admin, tatva_worker;
GRANT DELETE ON catalogue_ingest_images TO tatva_admin, tatva_worker;
GRANT SELECT, INSERT ON catalogue_source_fetches TO tatva_admin, tatva_worker;
GRANT SELECT, INSERT, UPDATE ON catalogue_field_provenance TO tatva_admin, tatva_worker;
GRANT SELECT ON catalogue_sources, catalogue_source_permissions, catalogue_suppliers,
  catalogue_finishes TO tatva_worker;
GRANT SELECT, INSERT ON catalogue_makers, catalogue_product_events, catalogue_prices TO tatva_worker;
GRANT SELECT, INSERT, UPDATE ON catalogue_products, catalogue_variants TO tatva_worker;
GRANT SELECT, INSERT ON catalogue_product_images TO tatva_worker;
