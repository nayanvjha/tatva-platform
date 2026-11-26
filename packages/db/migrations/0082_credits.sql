-- 0082 credits (G-24, Track G; DATA_MODEL section 7, D-G-10 default). No payment tables: MVP-D-002
-- (payments) is not recorded, so there is no checkout, subscription or payment event anywhere.
-- * `credit_accounts`: one balance per member, never below zero.
-- * `credit_ledger`: every change as a row (grant, revoke, starter, charge, refund). Append-only:
--   UPDATE is refused by a trigger for every role; DELETE is granted to the deletion worker role only
--   (J-10 erases a member's ledger with the account). `balance_after` makes the history readable.
--   One row per `(user_id, idempotency_key)`, so a retried charge is written once. Staff rows need the
--   staff member and a reason.
-- * `credit_prices`: credits per AI capability, staff-edited, `provisional` until a live run cost exists.
-- * `ai_runs.credit_price`: the price shown when the run was asked for; the charge uses it, so a price
--   change between asking and finishing never changes what the member was told.
-- Rollback: DROP TABLE credit_ledger, credit_accounts, credit_prices; DROP FUNCTION
-- credit_ledger_append_only; ALTER TABLE ai_runs DROP COLUMN credit_price.

CREATE TABLE credit_accounts (
  user_id     uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  balance     integer     NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_accounts_balance_ck CHECK (balance >= 0 AND balance <= 10000000)
);
CREATE TRIGGER credit_accounts_set_updated_at BEFORE UPDATE ON credit_accounts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE credit_ledger (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind             text        NOT NULL,
  amount           integer     NOT NULL,
  balance_after    integer     NOT NULL,
  capability       ai_capability,
  ai_run_id        uuid        REFERENCES ai_runs(id) ON DELETE SET NULL,
  staff_id         uuid        REFERENCES staff(id) ON DELETE SET NULL,
  reason           text,
  idempotency_key  text        NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT credit_ledger_kind_ck CHECK (kind IN ('grant', 'revoke', 'starter', 'charge', 'refund')),
  -- Grants, starters and refunds add; revokes and charges take away; nothing is a zero row.
  CONSTRAINT credit_ledger_sign_ck CHECK (
    (kind IN ('grant', 'starter', 'refund') AND amount > 0) OR (kind IN ('revoke', 'charge') AND amount < 0)),
  CONSTRAINT credit_ledger_balance_ck CHECK (balance_after >= 0),
  CONSTRAINT credit_ledger_staff_ck CHECK (
    kind NOT IN ('grant', 'revoke') OR (staff_id IS NOT NULL AND reason IS NOT NULL)),
  CONSTRAINT credit_ledger_reason_ck CHECK (reason IS NULL OR char_length(reason) BETWEEN 3 AND 500),
  CONSTRAINT credit_ledger_run_ck CHECK (kind NOT IN ('charge', 'refund') OR ai_run_id IS NOT NULL),
  CONSTRAINT credit_ledger_key_ck CHECK (char_length(idempotency_key) BETWEEN 1 AND 120),
  CONSTRAINT credit_ledger_key_uq UNIQUE (user_id, idempotency_key)
);
CREATE INDEX credit_ledger_user_idx ON credit_ledger (user_id, created_at DESC, id DESC);
CREATE INDEX credit_ledger_run_idx  ON credit_ledger (ai_run_id) WHERE ai_run_id IS NOT NULL;

CREATE FUNCTION credit_ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'credit_ledger is append-only';
END $$;
CREATE TRIGGER credit_ledger_no_update BEFORE UPDATE ON credit_ledger
  FOR EACH ROW EXECUTE FUNCTION credit_ledger_append_only();

CREATE TABLE credit_prices (
  capability   ai_capability PRIMARY KEY,
  credits      integer       NOT NULL,
  provisional  boolean       NOT NULL DEFAULT true,
  basis        text          NOT NULL,
  updated_by   uuid          REFERENCES staff(id) ON DELETE SET NULL,
  updated_at   timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT credit_prices_credits_ck CHECK (credits >= 0 AND credits <= 10000),
  CONSTRAINT credit_prices_basis_ck CHECK (char_length(basis) BETWEEN 3 AND 500)
);

ALTER TABLE ai_runs
  ADD COLUMN credit_price integer,
  ADD CONSTRAINT ai_runs_credit_price_ck CHECK (credit_price IS NULL OR credit_price >= 0);

-- The API reads balances, writes staff grants and holds the price on the run; the AI worker charges
-- (ledger row, balance, the run's credits_charged); the deletion worker erases with the account.
GRANT SELECT, INSERT, UPDATE ON credit_accounts TO tatva_app, tatva_ai;
GRANT SELECT, INSERT ON credit_ledger TO tatva_app, tatva_ai;
GRANT SELECT, INSERT, UPDATE ON credit_prices TO tatva_app;
GRANT SELECT ON credit_prices TO tatva_ai, tatva_worker;
GRANT SELECT ON credit_accounts, credit_ledger, credit_prices TO tatva_admin;
GRANT SELECT, DELETE ON credit_accounts, credit_ledger TO tatva_worker;
GRANT UPDATE (credits_charged) ON ai_runs TO tatva_ai;
