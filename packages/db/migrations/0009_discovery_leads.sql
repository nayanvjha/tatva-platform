-- 0009 discovery and leads: migration batch M6 (P8, P8-PLAN §4).
-- `leads` as 07-TATVA-MVP-DATABASE §3.14.4: website form submissions, stored only (no admin screen, MVP-D-037),
-- contact fields erased by J-18 twelve months after the last status change unless converted (07 J-18, D-P8-45).
-- `files.variants_meta` records the pixel size and byte size of each stored derivative (D-P8-23), so public
-- payloads and share previews can state width and height (SEO-004) without reading the image.
-- No search index is added: pg_trgm and the DISCOVERY-017 indexes exist since 0001 and 0005, and
-- `portfolio_feed_idx` (0007) serves the latest-published lookups. 3.10 adds an index only if EXPLAIN at
-- 10,000 profiles shows one is missing.

CREATE TYPE lead_kind   AS ENUM ('pro_interest', 'homeowner_interest', 'category_waitlist', 'contact');
CREATE TYPE lead_status AS ENUM ('new', 'contacted', 'converted', 'closed');

CREATE TABLE leads (
  id                  uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
  kind                lead_kind    NOT NULL,
  name                text,
  phone               text,
  email               citext,
  category_id         uuid         REFERENCES categories(id) ON DELETE RESTRICT,
  locality_id         uuid         REFERENCES localities(id) ON DELETE RESTRICT,
  message             text,
  source              text,
  utm                 jsonb,
  consent_notice_id   uuid         NOT NULL REFERENCES legal_notices(id) ON DELETE RESTRICT,
  status              lead_status  NOT NULL DEFAULT 'new',
  handled_by_staff_id uuid         REFERENCES staff(id) ON DELETE RESTRICT,
  converted_user_id   uuid         REFERENCES users(id) ON DELETE SET NULL,
  erased_at           timestamptz,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT leads_contact_ck  CHECK (erased_at IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT leads_erased_ck   CHECK (erased_at IS NULL
                                      OR (name IS NULL AND phone IS NULL AND email IS NULL AND message IS NULL)),
  CONSTRAINT leads_phone_ck    CHECK (phone IS NULL OR phone ~ '^\+91[0-9]{10}$'),
  CONSTRAINT leads_name_ck     CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT leads_email_ck    CHECK (email IS NULL OR char_length(email) <= 254),
  CONSTRAINT leads_message_ck  CHECK (message IS NULL OR char_length(message) BETWEEN 1 AND 1000),
  CONSTRAINT leads_source_ck   CHECK (source IS NULL OR source ~ '^[a-z0-9_-]{1,40}$'),
  CONSTRAINT leads_utm_ck      CHECK (utm IS NULL OR jsonb_typeof(utm) = 'object')
);

CREATE INDEX leads_queue_idx   ON leads (status, created_at);
CREATE INDEX leads_created_idx ON leads (created_at);
-- J-18 scans only rows that still hold contact data and never became an account.
CREATE INDEX leads_erasure_idx ON leads (updated_at) WHERE erased_at IS NULL AND converted_user_id IS NULL;

CREATE TRIGGER leads_set_updated_at BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The API stores leads; the worker erases their contact fields; nothing deletes them.
GRANT SELECT, INSERT ON leads TO tatva_app;
GRANT SELECT, UPDATE ON leads TO tatva_admin, tatva_worker;

-- {variant: {w, h, bytes}} for `original`, `display`, `thumb`, `crop_display`, `crop_thumb`.
ALTER TABLE files ADD COLUMN variants_meta jsonb NOT NULL DEFAULT '{}';
ALTER TABLE files ADD CONSTRAINT files_variants_meta_ck CHECK (jsonb_typeof(variants_meta) = 'object');
