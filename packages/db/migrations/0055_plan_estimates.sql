-- 0055 rate cards, estimate bands and vendor quote links (BF-131 running DS-058,
-- 32-AI-DESIGN-STUDIO IMPLEMENTATION-PROMPTS). SD-12 DECIDED as option B, staged (delegated,
-- 16 Nov 2026): staff enter dated public works schedule cards per city as low to high bands;
-- members see no rupee figure until the publisher's written permission is recorded (a switch,
-- seed 047, off). No rate row is written by this migration or by any seed. Forward-only and
-- additive.
--
-- Rate cards are staff data. A card is entered as a draft by one staff member and published by a
-- different one (two-person rule, D-DS-329). A published card is never edited: its fields and its
-- items are frozen by the triggers below, and a correction is a new card (D-DS-073).
--
-- Vendor quotes are member data. A homeowner links a professional's sent quotation (TB-11
-- `pro_documents`, tool `quotation`) to a version of one of their plans; the quotation body and
-- totals are copied at link time with a SHA-256 hash, so later tampering is visible. Accepting a
-- quote is recorded in an append-only history. Nothing here moves money: no payment, deposit,
-- invoice, ledger or contract object exists or is created (DS-058 item 11).

CREATE TABLE rate_cards (
  id                     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  title                  text        NOT NULL,
  source_kind            text        NOT NULL,
  source_name            text        NOT NULL,
  source_url             text        NOT NULL,
  edition                text        NOT NULL,
  city_slug              text        NOT NULL,
  effective_date         date        NOT NULL,
  retrieved_on           date        NOT NULL,
  review_by              date        NOT NULL,
  band_method            text        NOT NULL,
  licence_note           text        NOT NULL,
  status                 text        NOT NULL DEFAULT 'draft',
  entered_by_staff_id    uuid        REFERENCES staff(id) ON DELETE SET NULL,
  published_by_staff_id  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  published_at           timestamptz,
  withdrawn_by_staff_id  uuid        REFERENCES staff(id) ON DELETE SET NULL,
  withdrawn_at           timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rate_cards_title_ck       CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT rate_cards_kind_ck        CHECK (source_kind IN ('public_works_schedule')),
  CONSTRAINT rate_cards_source_ck      CHECK (char_length(source_name) BETWEEN 1 AND 160),
  CONSTRAINT rate_cards_url_ck         CHECK (source_url ~ '^https://' AND char_length(source_url) <= 500),
  CONSTRAINT rate_cards_edition_ck     CHECK (char_length(edition) BETWEEN 1 AND 80),
  CONSTRAINT rate_cards_city_ck        CHECK (city_slug ~ '^[a-z][a-z-]{1,39}$'),
  CONSTRAINT rate_cards_dates_ck       CHECK (retrieved_on >= effective_date AND review_by > effective_date),
  CONSTRAINT rate_cards_method_ck      CHECK (char_length(band_method) BETWEEN 1 AND 500),
  CONSTRAINT rate_cards_licence_ck     CHECK (char_length(licence_note) BETWEEN 1 AND 500),
  CONSTRAINT rate_cards_status_ck      CHECK (status IN ('draft', 'published', 'withdrawn')),
  CONSTRAINT rate_cards_published_ck   CHECK (status = 'draft' OR published_at IS NOT NULL),
  CONSTRAINT rate_cards_withdrawn_ck   CHECK (status <> 'withdrawn' OR withdrawn_at IS NOT NULL),
  -- Two people: the publisher is never the staff member who entered the card.
  CONSTRAINT rate_cards_two_person_ck  CHECK (published_by_staff_id IS NULL
                                              OR published_by_staff_id IS DISTINCT FROM entered_by_staff_id)
);
CREATE INDEX rate_cards_city_idx ON rate_cards (city_slug, status, effective_date DESC);

CREATE TABLE rate_card_items (
  id           uuid    PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id      uuid    NOT NULL REFERENCES rate_cards(id) ON DELETE CASCADE,
  item_code    text    NOT NULL,
  category     text    NOT NULL,
  description  text    NOT NULL,
  unit         text    NOT NULL,
  budget_band  text,
  low_paise    bigint  NOT NULL,
  high_paise   bigint  NOT NULL,
  notes        text    NOT NULL DEFAULT '',
  CONSTRAINT rate_card_items_code_uq   UNIQUE (card_id, item_code),
  CONSTRAINT rate_card_items_code_ck   CHECK (item_code ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$'),
  CONSTRAINT rate_card_items_cat_ck    CHECK (category IN ('flooring', 'skirting', 'wall_finish',
                                         'ceiling', 'doors', 'windows', 'ventilators', 'electrical',
                                         'furniture', 'walls')),
  CONSTRAINT rate_card_items_desc_ck   CHECK (char_length(description) BETWEEN 1 AND 200),
  CONSTRAINT rate_card_items_unit_ck   CHECK (unit IN ('nos', 'set', 'lot', 'sq_ft', 'running_ft',
                                         'sq_m', 'running_m', 'point')),
  CONSTRAINT rate_card_items_band_ck   CHECK (budget_band IS NULL
                                              OR budget_band IN ('budget_friendly', 'balanced', 'premium')),
  CONSTRAINT rate_card_items_paise_ck  CHECK (low_paise >= 0 AND low_paise <= high_paise
                                              AND high_paise <= 1000000000),
  CONSTRAINT rate_card_items_notes_ck  CHECK (char_length(notes) <= 300)
);
-- One item per trade, unit and budget mark on a card (so the engine's pick is never ambiguous).
CREATE UNIQUE INDEX rate_card_items_pick_uq
  ON rate_card_items (card_id, category, unit, coalesce(budget_band, ''));

-- A card leaves draft only forward (draft to published to withdrawn), and once it has left draft
-- nothing but its withdrawal fields may change.
CREATE FUNCTION rate_cards_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'withdrawn'
     AND (NEW.status <> 'withdrawn' OR NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at) THEN
    RAISE EXCEPTION 'rate card % is withdrawn and cannot change', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'published' AND NEW.status NOT IN ('published', 'withdrawn') THEN
    RAISE EXCEPTION 'a published rate card can only be withdrawn' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'draft' AND NEW.status = 'withdrawn' THEN
    RAISE EXCEPTION 'a draft rate card is not withdrawn' USING ERRCODE = 'check_violation';
  END IF;
  -- Staff columns may still be nulled by a staff member's deletion (ON DELETE SET NULL).
  IF OLD.status <> 'draft' AND
     (NEW.title, NEW.source_kind, NEW.source_name, NEW.source_url, NEW.edition, NEW.city_slug,
      NEW.effective_date, NEW.retrieved_on, NEW.review_by, NEW.band_method, NEW.licence_note,
      NEW.published_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.title, OLD.source_kind, OLD.source_name, OLD.source_url, OLD.edition, OLD.city_slug,
      OLD.effective_date, OLD.retrieved_on, OLD.review_by, OLD.band_method, OLD.licence_note,
      OLD.published_at, OLD.created_at) THEN
    RAISE EXCEPTION 'a published rate card is never edited; enter a new card' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rate_cards_freeze_trg BEFORE UPDATE ON rate_cards
  FOR EACH ROW EXECUTE FUNCTION rate_cards_freeze();

-- Items change only while their card is a draft.
CREATE FUNCTION rate_card_items_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  card_status text;
BEGIN
  SELECT status INTO card_status FROM rate_cards WHERE id = coalesce(NEW.card_id, OLD.card_id);
  -- The card itself is being deleted (cascade): nothing to protect.
  IF card_status IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  IF card_status <> 'draft' THEN
    RAISE EXCEPTION 'the items of a published rate card are never edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER rate_card_items_freeze_trg BEFORE INSERT OR UPDATE OR DELETE ON rate_card_items
  FOR EACH ROW EXECUTE FUNCTION rate_card_items_freeze();

CREATE TABLE plan_quotes (
  id                          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id                     uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  plan_version                integer     NOT NULL,
  pro_document_id             uuid        REFERENCES pro_documents(id) ON DELETE SET NULL,
  pro_document_version        integer     NOT NULL,
  conversation_id             uuid        NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  professional_id             uuid        NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
  professional_name_snapshot  text        NOT NULL,
  title_snapshot              text        NOT NULL,
  body_snapshot               jsonb       NOT NULL,
  totals_snapshot             jsonb       NOT NULL,
  made_with_ai                boolean     NOT NULL DEFAULT false,
  figures_removed             boolean     NOT NULL DEFAULT false,
  snapshot_hash               text        NOT NULL,
  status                      text        NOT NULL DEFAULT 'linked',
  linked_by_user_id           uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  accepted_at                 timestamptz,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT plan_quotes_version_ck  CHECK (plan_version >= 1 AND pro_document_version BETWEEN 1 AND 99),
  CONSTRAINT plan_quotes_name_ck     CHECK (char_length(professional_name_snapshot) BETWEEN 1 AND 120),
  CONSTRAINT plan_quotes_title_ck    CHECK (char_length(title_snapshot) BETWEEN 1 AND 120),
  CONSTRAINT plan_quotes_body_ck     CHECK (jsonb_typeof(body_snapshot) = 'object'
                                            AND jsonb_typeof(totals_snapshot) = 'object'),
  CONSTRAINT plan_quotes_hash_ck     CHECK (snapshot_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT plan_quotes_status_ck   CHECK (status IN ('linked', 'accepted', 'superseded', 'unlinked')),
  CONSTRAINT plan_quotes_accepted_ck CHECK ((status = 'accepted') = (accepted_at IS NOT NULL))
);
-- One live link per document and plan; one accepted quote per plan version at a time.
CREATE UNIQUE INDEX plan_quotes_doc_uq ON plan_quotes (plan_id, pro_document_id)
  WHERE status IN ('linked', 'accepted') AND pro_document_id IS NOT NULL;
CREATE UNIQUE INDEX plan_quotes_accepted_uq ON plan_quotes (plan_id, plan_version)
  WHERE status = 'accepted';
CREATE INDEX plan_quotes_plan_idx ON plan_quotes (plan_id, created_at DESC);
CREATE INDEX plan_quotes_professional_idx ON plan_quotes (professional_id);
CREATE TRIGGER plan_quotes_set_updated_at BEFORE UPDATE ON plan_quotes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The snapshot of a link never changes after it is written.
CREATE FUNCTION plan_quotes_snapshot_freeze() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.plan_id, NEW.plan_version, NEW.pro_document_version, NEW.conversation_id,
      NEW.professional_id, NEW.title_snapshot, NEW.body_snapshot, NEW.totals_snapshot,
      NEW.snapshot_hash, NEW.linked_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.plan_id, OLD.plan_version, OLD.pro_document_version, OLD.conversation_id,
      OLD.professional_id, OLD.title_snapshot, OLD.body_snapshot, OLD.totals_snapshot,
      OLD.snapshot_hash, OLD.linked_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a linked quotation snapshot is never edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER plan_quotes_snapshot_freeze_trg BEFORE UPDATE ON plan_quotes
  FOR EACH ROW EXECUTE FUNCTION plan_quotes_snapshot_freeze();

-- Acceptance history, append-only: rows are only inserted (no UPDATE grant to anyone).
CREATE TABLE plan_quote_acceptances (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id         uuid        NOT NULL REFERENCES plan_quotes(id) ON DELETE CASCADE,
  action           text        NOT NULL,
  by_user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at               timestamptz NOT NULL DEFAULT now(),
  wording_version  text        NOT NULL,
  wording          text        NOT NULL DEFAULT '',
  snapshot_hash    text        NOT NULL,
  CONSTRAINT plan_quote_acceptances_action_ck CHECK (action IN ('accepted', 'withdrawn')),
  CONSTRAINT plan_quote_acceptances_hash_ck   CHECK (snapshot_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT plan_quote_acceptances_wording_ck CHECK (char_length(wording) <= 600
                                                      AND char_length(wording_version) BETWEEN 1 AND 20)
);
CREATE INDEX plan_quote_acceptances_quote_idx ON plan_quote_acceptances (quote_id, at);

CREATE FUNCTION plan_quote_acceptances_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'quote acceptance history is append-only' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER plan_quote_acceptances_append_only_trg BEFORE UPDATE ON plan_quote_acceptances
  FOR EACH ROW EXECUTE FUNCTION plan_quote_acceptances_append_only();

-- Grants (DS-058 section 9). Members read published cards and write their own quote links;
-- acceptance rows are inserted only. Staff enter and publish cards. The worker deletes for J-10.
GRANT SELECT ON rate_cards, rate_card_items TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON plan_quotes TO tatva_app;
GRANT SELECT, INSERT ON plan_quote_acceptances TO tatva_app;
GRANT SELECT, INSERT, UPDATE ON rate_cards TO tatva_admin;
GRANT SELECT, INSERT ON rate_card_items TO tatva_admin;
GRANT SELECT ON plan_quotes, plan_quote_acceptances TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON plan_quotes TO tatva_worker;
GRANT SELECT, DELETE ON plan_quote_acceptances TO tatva_worker;
