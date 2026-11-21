-- 0064 supplier portal (EC-017, TATVA-DOCS/36 Prompt 017; D-EC-06, D-EC-05, D-EC-10, D-EC-14).
--
-- The first stage of the supplier side of the marketplace, on top of the EC-004 supplier
-- organisation (0059) and the EC-005 ingestion pipeline (0060):
-- * `catalogue_supplier_members`: the people of a supplier organisation. Staff add a member by
--   phone number (D-EC-1702); the row links to the Tatva account the first time that number signs
--   in on the web. One live membership per phone number. Removed, never deleted.
-- * `catalogue_suppliers` gains the public profile (about, service areas, delivery notes), a
--   profile change the supplier proposed and staff have not yet published (D-EC-1705), and the
--   supplier's own web address, which staff set only from the written permission (D-EC-1706).
-- * `catalogue_ingest_jobs` gains `created_by_member`: a sheet a supplier member uploaded through
--   the same J-40 pipeline (D-EC-1704). Every imported product still waits for staff review.
-- * `catalogue_supplier_enquiries` and `catalogue_supplier_enquiry_messages`: "Ask the supplier"
--   (D-EC-1707). A signed-in member's question about a product, with the consent they gave to share
--   their first name and the question, and the replies. No review, rating or price (D-EC-10,
--   D-EC-0601).
--
-- Account deletion (worker J-09): the member's enquiries are deleted; a membership is removed and
-- its phone number cleared; a supplier member's replies keep their text with no person named.
--
-- Rollback strategy (the migrator is forward-only, 07 section 8.1): a later migration reverses this
-- one in this order, losing only the rows and columns added here:
--   DROP TABLE catalogue_supplier_enquiry_messages, catalogue_supplier_enquiries;
--   ALTER TABLE catalogue_ingest_jobs DROP COLUMN created_by_member;
--   DROP TABLE catalogue_supplier_members;
--   ALTER TABLE catalogue_suppliers DROP COLUMN about, DROP COLUMN service_areas,
--     DROP COLUMN delivery_notes, DROP COLUMN public_url, DROP COLUMN public_url_set_at,
--     DROP COLUMN public_url_set_by_staff, DROP COLUMN profile_draft, DROP COLUMN profile_draft_at,
--     DROP COLUMN profile_draft_by, DROP COLUMN profile_note, DROP COLUMN profile_published_at;
-- Every existing column and row of 0059 and 0060 is untouched.

ALTER TABLE catalogue_suppliers
  ADD COLUMN about                  text,
  ADD COLUMN service_areas          text[]      NOT NULL DEFAULT '{}',
  ADD COLUMN delivery_notes         text,
  ADD COLUMN public_url             text,
  ADD COLUMN public_url_set_at      timestamptz,
  ADD COLUMN public_url_set_by_staff uuid       REFERENCES staff(id) ON DELETE SET NULL,
  ADD COLUMN profile_draft          jsonb,
  ADD COLUMN profile_draft_at       timestamptz,
  ADD COLUMN profile_draft_by       uuid        REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN profile_note           text,
  ADD COLUMN profile_published_at   timestamptz,
  ADD CONSTRAINT catalogue_suppliers_about_ck    CHECK (about IS NULL OR char_length(about) BETWEEN 1 AND 1000),
  ADD CONSTRAINT catalogue_suppliers_areas_ck    CHECK (cardinality(service_areas) <= 20
                                                        AND array_position(service_areas, NULL) IS NULL),
  ADD CONSTRAINT catalogue_suppliers_delivery_ck CHECK (delivery_notes IS NULL OR char_length(delivery_notes) BETWEEN 1 AND 500),
  -- The supplier's own page: https only, never a social or pin site, set by staff with a date.
  ADD CONSTRAINT catalogue_suppliers_url_ck      CHECK (public_url IS NULL OR (
                                                        char_length(public_url) <= 300
                                                        AND public_url ~ '^https://[^/\s@]+(/\S*)?$'
                                                        AND lower(public_url) !~ '(pinterest|instagram|houzz|facebook)\.')),
  ADD CONSTRAINT catalogue_suppliers_url_set_ck  CHECK (public_url IS NULL OR public_url_set_at IS NOT NULL),
  ADD CONSTRAINT catalogue_suppliers_draft_ck    CHECK ((profile_draft IS NULL) = (profile_draft_at IS NULL)
                                                        AND (profile_draft IS NULL OR jsonb_typeof(profile_draft) = 'object')),
  ADD CONSTRAINT catalogue_suppliers_pnote_ck    CHECK (profile_note IS NULL OR char_length(profile_note) BETWEEN 1 AND 500);

CREATE TABLE catalogue_supplier_members (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id      uuid        NOT NULL REFERENCES catalogue_suppliers(id) ON DELETE RESTRICT,
  phone            text,
  user_id          uuid        REFERENCES users(id) ON DELETE SET NULL,
  role             text        NOT NULL DEFAULT 'member',
  status           text        NOT NULL DEFAULT 'invited',
  added_by_staff   uuid        REFERENCES staff(id) ON DELETE SET NULL,
  linked_at        timestamptz,
  removed_at       timestamptz,
  removed_by_staff uuid        REFERENCES staff(id) ON DELETE SET NULL,
  removed_reason   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_supplier_members_role_ck    CHECK (role IN ('owner', 'member')),
  CONSTRAINT catalogue_supplier_members_status_ck  CHECK (status IN ('invited', 'active', 'removed')),
  -- The same phone rule as `users` (India only today).
  CONSTRAINT catalogue_supplier_members_phone_ck   CHECK (phone IS NULL OR phone ~ '^\+91[0-9]{10}$'),
  CONSTRAINT catalogue_supplier_members_live_ck    CHECK (status = 'removed' OR phone IS NOT NULL),
  CONSTRAINT catalogue_supplier_members_active_ck  CHECK (status <> 'active' OR (user_id IS NOT NULL AND linked_at IS NOT NULL)),
  CONSTRAINT catalogue_supplier_members_removed_ck CHECK ((status = 'removed') = (removed_at IS NOT NULL)),
  CONSTRAINT catalogue_supplier_members_reason_ck  CHECK (removed_reason IS NULL OR char_length(removed_reason) BETWEEN 1 AND 500)
);
CREATE TRIGGER catalogue_supplier_members_set_updated_at BEFORE UPDATE ON catalogue_supplier_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- One live membership per phone number and per account (D-EC-1702).
CREATE UNIQUE INDEX catalogue_supplier_members_phone_uq ON catalogue_supplier_members (phone)
  WHERE status <> 'removed';
CREATE UNIQUE INDEX catalogue_supplier_members_user_uq ON catalogue_supplier_members (user_id)
  WHERE status <> 'removed' AND user_id IS NOT NULL;
CREATE INDEX catalogue_supplier_members_supplier_idx ON catalogue_supplier_members (supplier_id, status);

ALTER TABLE catalogue_ingest_jobs
  ADD COLUMN created_by_member uuid REFERENCES catalogue_supplier_members(id) ON DELETE SET NULL;
CREATE INDEX catalogue_ingest_jobs_member_idx ON catalogue_ingest_jobs (created_by_member)
  WHERE created_by_member IS NOT NULL;

CREATE TABLE catalogue_supplier_enquiries (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id            uuid        NOT NULL REFERENCES catalogue_suppliers(id) ON DELETE RESTRICT,
  product_id             uuid        REFERENCES catalogue_products(id) ON DELETE SET NULL,
  product_name_snapshot  text        NOT NULL,
  user_id                uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status                 text        NOT NULL DEFAULT 'open',
  -- What the member agreed to share, and when (D-EC-1707): their first name and the question.
  consent_at             timestamptz NOT NULL,
  consent_version        text        NOT NULL,
  member_last_read_at    timestamptz,
  supplier_last_read_at  timestamptz,
  last_message_at        timestamptz NOT NULL DEFAULT now(),
  closed_at              timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_supplier_enquiries_status_ck  CHECK (status IN ('open', 'answered', 'closed')),
  CONSTRAINT catalogue_supplier_enquiries_closed_ck  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CONSTRAINT catalogue_supplier_enquiries_name_ck    CHECK (char_length(product_name_snapshot) BETWEEN 1 AND 200),
  CONSTRAINT catalogue_supplier_enquiries_consent_ck CHECK (consent_version ~ '^[a-z0-9.-]{1,40}$')
);
CREATE TRIGGER catalogue_supplier_enquiries_set_updated_at BEFORE UPDATE ON catalogue_supplier_enquiries
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
-- Asking again about the same product while an enquiry is open adds to it (D-EC-1707).
CREATE UNIQUE INDEX catalogue_supplier_enquiries_open_uq ON catalogue_supplier_enquiries
  (user_id, supplier_id, product_id) NULLS NOT DISTINCT WHERE status <> 'closed';
CREATE INDEX catalogue_supplier_enquiries_supplier_idx ON catalogue_supplier_enquiries
  (supplier_id, last_message_at DESC);
CREATE INDEX catalogue_supplier_enquiries_user_idx ON catalogue_supplier_enquiries
  (user_id, last_message_at DESC);

CREATE TABLE catalogue_supplier_enquiry_messages (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id      uuid        NOT NULL REFERENCES catalogue_supplier_enquiries(id) ON DELETE CASCADE,
  sender          text        NOT NULL,
  sender_user_id  uuid        REFERENCES users(id) ON DELETE SET NULL,
  body            text        NOT NULL,
  client_msg_id   uuid        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_supplier_enquiry_messages_sender_ck CHECK (sender IN ('member', 'supplier')),
  CONSTRAINT catalogue_supplier_enquiry_messages_body_ck   CHECK (char_length(body) BETWEEN 1 AND 2000),
  CONSTRAINT catalogue_supplier_enquiry_messages_client_uq UNIQUE (enquiry_id, client_msg_id)
);
CREATE INDEX catalogue_supplier_enquiry_messages_enquiry_idx ON catalogue_supplier_enquiry_messages
  (enquiry_id, created_at);

-- Grants. The member API reads and writes the supplier area and enquiries; it reads its own
-- organisation's import jobs and rows and queues sheets (0060 granted those to staff and worker
-- only). Staff manage members and see enquiries; the worker runs the account deletion.
GRANT SELECT (id, slug, name, city, status, verified_at, about, service_areas, delivery_notes,
              public_url, profile_draft, profile_draft_at, profile_note, profile_published_at)
  ON catalogue_suppliers TO tatva_app;
GRANT UPDATE (profile_draft, profile_draft_at, profile_draft_by, profile_note)
  ON catalogue_suppliers TO tatva_app;
GRANT SELECT, UPDATE ON catalogue_supplier_members TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON catalogue_supplier_members TO tatva_admin;
GRANT SELECT, UPDATE ON catalogue_supplier_members TO tatva_worker;
GRANT SELECT, INSERT, UPDATE ON catalogue_supplier_enquiries, catalogue_supplier_enquiry_messages
  TO tatva_app;
GRANT SELECT ON catalogue_supplier_enquiries, catalogue_supplier_enquiry_messages TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON catalogue_supplier_enquiries, catalogue_supplier_enquiry_messages
  TO tatva_worker;
GRANT SELECT, INSERT, UPDATE ON catalogue_ingest_jobs TO tatva_app;
GRANT SELECT ON catalogue_ingest_rows, catalogue_ingest_images TO tatva_app;
GRANT SELECT (id, kind, name, supplier_id, maker_id, status, fetch_base_url) ON catalogue_sources TO tatva_app;
GRANT SELECT (id, source_id, allow_display, allow_server_fetch, granted_on, attribution_text,
              expires_on, revoked_at, created_at)
  ON catalogue_source_permissions TO tatva_app;
