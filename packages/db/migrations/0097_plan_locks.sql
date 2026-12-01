-- 0097 plan locks kept by the server (Scenario 2 W1.07; D-BF-0701 lock kinds).
-- * `plan_locks`: the locks a plan keeps ("Keep the Pooja room"), one row per lock. A lock is
--   stopped by setting removed_by and removed_at, never by deleting the row, so who kept what stays
--   on record. One current row per (plan, lock id). The lock body is the BF-070 `Lock` contract.
-- * `home_plan_versions.locks`: the locks in force when the version was written, copied at insert.
--   Versions stay frozen (0090): the column is filled only by the insert. Adding the column with a
--   default fires no row trigger.
-- * Grants: the API inserts and stops locks; the worker inserts for the backfill.
-- * Additive only. Rollback: drop the table and the column; the editor's own lock check still runs.

CREATE TABLE plan_locks (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id                  uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  lock_id                  text        NOT NULL CHECK (length(lock_id) BETWEEN 1 AND 64),
  lock                     jsonb       NOT NULL CHECK (jsonb_typeof(lock) = 'object'),
  created_by               uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_by_name_snapshot text        CHECK (created_by_name_snapshot IS NULL OR length(created_by_name_snapshot) <= 120),
  created_at               timestamptz NOT NULL DEFAULT now(),
  removed_by               uuid        REFERENCES users(id) ON DELETE SET NULL,
  removed_at               timestamptz,
  CONSTRAINT plan_locks_removed_ck CHECK (removed_by IS NULL OR removed_at IS NOT NULL)
);
CREATE UNIQUE INDEX plan_locks_current_uq ON plan_locks (plan_id, lock_id) WHERE removed_at IS NULL;
CREATE INDEX plan_locks_plan_idx ON plan_locks (plan_id) WHERE removed_at IS NULL;

ALTER TABLE home_plan_versions ADD COLUMN locks jsonb NOT NULL DEFAULT '[]'::jsonb
  CONSTRAINT home_plan_versions_locks_ck CHECK (jsonb_typeof(locks) = 'array');

GRANT SELECT, INSERT, UPDATE ON plan_locks TO tatva_app;
GRANT SELECT, INSERT ON plan_locks TO tatva_worker;
-- Account erasure (J-10): a kept lock loses its author's name and quoted words.
GRANT UPDATE (created_by, created_by_name_snapshot, lock, removed_by) ON plan_locks TO tatva_worker;
GRANT SELECT ON plan_locks TO tatva_admin;
