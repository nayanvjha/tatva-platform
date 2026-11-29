-- 0090 quote records kept and plan versions frozen (Scenario 2 W0.02, Parts 2 and 3; roadmap FD-03
-- register 3 and FD-04 register 4, both S2). Two independent changes in one file because W0.02 holds
-- one reserved migration number; each part has its own rollback note and reverts on its own.
--
-- PART 2 (FD-03). A linked quote and its acceptance history were removed by ON DELETE CASCADE when the
-- professional or the member row was hard-deleted. J-10 tombstones people instead of deleting them, so
-- the cascade was latent, but one raw DELETE would have erased another person's record silently. The
-- three links to people become RESTRICT, and each row carries the name it showed, so erasure replaces
-- names and keeps records (as plan_reviews, site_visits and execution_approvals already do).
--
-- Homeowner erasure decision (W0.02, 29 Nov 2026): a homeowner's own erasure still removes their own
-- plans whole (J-10 `DELETE FROM home_plans`), and their quote links and acceptance history go with
-- those plans through plan_quotes.plan_id and plan_quote_acceptances.quote_id, which stay CASCADE.
-- That record is the homeowner's own and holds their choices, so it is erased with them. Only the
-- copy that belongs to another person is kept: a quote and acceptance on someone else's plan (none
-- can be made through the API today) keep their rows with the name replaced by J-10.
-- plan_quotes.conversation_id stays CASCADE: J-10 deletes a conversation only when both sides are
-- erased, and by then the homeowner's plans are gone or going with the same erasure.
--
-- Rollback (Part 2), tried on a scratch database on 29 Nov 2026: a forward migration that runs
--   ALTER TABLE plan_quotes
--     DROP CONSTRAINT plan_quotes_professional_id_fkey,
--     ADD CONSTRAINT plan_quotes_professional_id_fkey FOREIGN KEY (professional_id)
--       REFERENCES professionals(id) ON DELETE CASCADE,
--     DROP CONSTRAINT plan_quotes_linked_by_user_id_fkey,
--     ADD CONSTRAINT plan_quotes_linked_by_user_id_fkey FOREIGN KEY (linked_by_user_id)
--       REFERENCES users(id) ON DELETE CASCADE;
--   ALTER TABLE plan_quote_acceptances
--     DROP CONSTRAINT plan_quote_acceptances_by_user_id_fkey,
--     ADD CONSTRAINT plan_quote_acceptances_by_user_id_fkey FOREIGN KEY (by_user_id)
--       REFERENCES users(id) ON DELETE CASCADE;
--   CREATE OR REPLACE FUNCTION plan_quote_acceptances_append_only() (the always-raise body of 0056);
--   REVOKE UPDATE (by_name_snapshot) ON plan_quote_acceptances FROM tatva_worker;
--   The two snapshot columns can stay.
--
-- PART 3 (FD-04). A saved plan version is history: a change always makes a new version. UPDATE is
-- refused for every role; DELETE only when the parent plan row is already gone (the cascade from
-- deleting a plan or erasing its owner), as project_estimates_frozen does (0041).
--
-- Rollback (Part 3), tried on a scratch database on 29 Nov 2026: a forward migration that runs
--   DROP TRIGGER home_plan_versions_frozen_trg ON home_plan_versions;
--   DROP FUNCTION home_plan_versions_frozen();
--   GRANT UPDATE ON home_plan_versions TO tatva_app;

-- ---------------------------------------------------------------------------------------------
-- Part 2
-- ---------------------------------------------------------------------------------------------

ALTER TABLE plan_quotes
  DROP CONSTRAINT plan_quotes_professional_id_fkey,
  ADD CONSTRAINT plan_quotes_professional_id_fkey FOREIGN KEY (professional_id)
    REFERENCES professionals(id) ON DELETE RESTRICT,
  DROP CONSTRAINT plan_quotes_linked_by_user_id_fkey,
  ADD CONSTRAINT plan_quotes_linked_by_user_id_fkey FOREIGN KEY (linked_by_user_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN linked_by_name_snapshot text,
  ADD CONSTRAINT plan_quotes_linked_by_name_ck
    CHECK (linked_by_name_snapshot IS NULL OR char_length(linked_by_name_snapshot) BETWEEN 1 AND 120);

ALTER TABLE plan_quote_acceptances
  DROP CONSTRAINT plan_quote_acceptances_by_user_id_fkey,
  ADD CONSTRAINT plan_quote_acceptances_by_user_id_fkey FOREIGN KEY (by_user_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN by_name_snapshot text,
  ADD CONSTRAINT plan_quote_acceptances_by_name_ck
    CHECK (by_name_snapshot IS NULL OR char_length(by_name_snapshot) BETWEEN 1 AND 120);

-- Acceptance history stays append-only, with one exception: the name snapshot may be replaced (J-10
-- erasure). Every other column is compared, so no history can change through this door.
CREATE OR REPLACE FUNCTION plan_quote_acceptances_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.quote_id, NEW.action, NEW.by_user_id, NEW.at, NEW.wording_version, NEW.wording,
      NEW.snapshot_hash)
     IS DISTINCT FROM
     (OLD.id, OLD.quote_id, OLD.action, OLD.by_user_id, OLD.at, OLD.wording_version, OLD.wording,
      OLD.snapshot_hash) THEN
    RAISE EXCEPTION 'quote acceptance history is append-only' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- Backfill: the name each person had when this migration ran (a tombstoned account already reads as
-- its tombstone). A member with no name keeps NULL, which every reader shows as "Tatva member".
UPDATE plan_quotes q SET linked_by_name_snapshot = left(u.name, 120)
  FROM users u
 WHERE u.id = q.linked_by_user_id AND q.linked_by_name_snapshot IS NULL
   AND nullif(btrim(u.name), '') IS NOT NULL;
UPDATE plan_quote_acceptances a SET by_name_snapshot = left(u.name, 120)
  FROM users u
 WHERE u.id = a.by_user_id AND a.by_name_snapshot IS NULL
   AND nullif(btrim(u.name), '') IS NOT NULL;

-- J-10 replaces the acceptance name; it still cannot change anything else (trigger above).
GRANT UPDATE (by_name_snapshot) ON plan_quote_acceptances TO tatva_worker;

-- ---------------------------------------------------------------------------------------------
-- Part 3
-- ---------------------------------------------------------------------------------------------

CREATE FUNCTION home_plan_versions_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM home_plans p WHERE p.id = OLD.plan_id) THEN
      RAISE EXCEPTION 'home_plan_versions_frozen: a saved plan version is deleted only with its plan'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'home_plan_versions_frozen: a saved plan version is never edited; save a new version'
    USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER home_plan_versions_frozen_trg BEFORE UPDATE OR DELETE ON home_plan_versions
  FOR EACH ROW EXECUTE FUNCTION home_plan_versions_frozen();

-- The API never edits a stored version, so it no longer holds the right to.
REVOKE UPDATE ON home_plan_versions FROM tatva_app;
