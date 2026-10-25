-- 0011 safety: migration batch M8 (P10, P10-PLAN §4).
-- `blocks`, `reports` and `moderation_actions` as 07-TATVA-MVP-DATABASE §3.12 (DDL lines 2532 to 2582,
-- indexes 2803 to 2811). Changes from 07:
-- * No `reports.context_consultation_id` (and so no `reports_context_ck` or `reports_context_idx`):
--   consultations are cut (MVP-D-119) and their table does not exist (D-P10-02).
-- * A note is required for reason `other` (SRS §21.3 rule 13), but the API checks it, not the table: J-10
--   nulls an erased reporter's notes (07 §9.2 step 8), which a table check would refuse.
-- * No row-level security: the repo uses none, so `blocks_owner` (07 line 2950) is enforced by the API's
--   queries, which only ever read the caller's own rows or the both-ways check (D-P10-03, D-P10-04).
-- * `moderation_reason_code` already exists (0001) and is reused.
-- The API holds a reported message by setting `messages.moderation_hidden_at` (D-P10-12), so the app role gets
-- UPDATE on that one column. Retention: blocks ERASE (J-10 deletes them both ways), reports and
-- moderation_actions KEEP (J-10 nulls the erased reporter's notes) (07 §9.1).

CREATE TYPE report_target          AS ENUM ('user', 'message', 'portfolio_project', 'portfolio_image');
CREATE TYPE report_reason          AS ENUM ('spam', 'abuse', 'fake', 'copyright', 'inappropriate', 'other');
CREATE TYPE report_status          AS ENUM ('open', 'in_review', 'actioned', 'dismissed');
CREATE TYPE report_severity        AS ENUM ('low', 'normal', 'high');
CREATE TYPE moderation_source      AS ENUM ('staff', 'automated');
CREATE TYPE moderation_target      AS ENUM ('user', 'professional', 'message', 'portfolio_project',
                                            'portfolio_image', 'file');
CREATE TYPE moderation_action_type AS ENUM ('hold', 'hide', 'restore', 'dismiss', 'warn', 'suspend', 'reinstate',
                                            'suspend_publishing', 'reinstate_publishing');

CREATE TABLE blocks (
  blocker_user_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_user_id, blocked_user_id),
  CONSTRAINT blocks_not_self_ck CHECK (blocker_user_id <> blocked_user_id)
);

CREATE TABLE reports (
  id                   uuid            PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id     uuid            NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  subject_user_id      uuid            REFERENCES users(id) ON DELETE RESTRICT,
  target_type          report_target   NOT NULL,
  target_id            uuid            NOT NULL,
  reason               report_reason   NOT NULL,
  severity             report_severity NOT NULL DEFAULT 'normal',
  note                 text,
  status               report_status   NOT NULL DEFAULT 'open',
  auto_hidden_at       timestamptz,
  assigned_staff_id    uuid            REFERENCES staff(id) ON DELETE RESTRICT,
  decided_by_staff_id  uuid            REFERENCES staff(id) ON DELETE RESTRICT,
  decided_at           timestamptz,
  reporter_notified_at timestamptz,
  created_at           timestamptz     NOT NULL DEFAULT now(),
  updated_at           timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT reports_note_ck    CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 1000),
  CONSTRAINT reports_decided_ck CHECK (status NOT IN ('actioned', 'dismissed')
                                       OR (decided_at IS NOT NULL AND decided_by_staff_id IS NOT NULL))
);

CREATE TABLE moderation_actions (
  id              uuid                   PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id       uuid                   REFERENCES reports(id) ON DELETE RESTRICT,
  source          moderation_source      NOT NULL,
  staff_id        uuid                   REFERENCES staff(id) ON DELETE RESTRICT,
  subject_user_id uuid                   REFERENCES users(id) ON DELETE RESTRICT,
  target_type     moderation_target      NOT NULL,
  target_id       uuid                   NOT NULL,
  action          moderation_action_type NOT NULL,
  reason_code     moderation_reason_code NOT NULL,
  note            text,
  created_at      timestamptz            NOT NULL DEFAULT now(),
  CONSTRAINT modaction_actor_ck CHECK ((source = 'staff' AND staff_id IS NOT NULL)
                                       OR (source = 'automated' AND staff_id IS NULL)),
  CONSTRAINT modaction_automated_ck CHECK (source = 'staff' OR action = 'hold'),
  CONSTRAINT modaction_note_ck CHECK (source = 'automated' OR (note IS NOT NULL AND char_length(note) > 0)),
  CONSTRAINT modaction_no_violation_ck CHECK (reason_code <> 'no_violation'
                                              OR action IN ('dismiss', 'restore', 'reinstate', 'reinstate_publishing')),
  CONSTRAINT modaction_suspend_reason_ck CHECK (action <> 'suspend' OR reason_code IN
                                                ('fake_identity', 'abuse', 'spam', 'copyright_repeat',
                                                 'fraud_suspected', 'verification_revoked', 'other')),
  CONSTRAINT modaction_automated_reason_ck CHECK (source = 'staff' OR reason_code IN
                                                  ('unsafe_image', 'spam', 'abuse', 'fake', 'copyright',
                                                   'inappropriate', 'other'))
);

-- The reverse half of the both-ways check (the primary key covers blocker first).
CREATE INDEX blocks_blocked_idx        ON blocks (blocked_user_id);
-- One open report per reporter and target (SAFETY-005, 409 REPORT_EXISTS).
CREATE UNIQUE INDEX reports_dedupe_uq  ON reports (reporter_user_id, target_type, target_id)
  WHERE status IN ('open', 'in_review');
-- P14's queue, the distinct-reporter count per target (SAFETY-006), the subject's history.
CREATE INDEX reports_queue_idx         ON reports (status, severity, created_at);
CREATE INDEX reports_target_idx        ON reports (target_type, target_id);
CREATE INDEX reports_subject_idx       ON reports (subject_user_id, created_at DESC) WHERE subject_user_id IS NOT NULL;
-- L-24: a reporter's reports in the last 24 hours, counted from the table (D-P10-05).
CREATE INDEX reports_reporter_idx      ON reports (reporter_user_id, created_at DESC);
CREATE INDEX modactions_target_idx     ON moderation_actions (target_type, target_id, created_at DESC);
CREATE INDEX modactions_subject_idx    ON moderation_actions (subject_user_id, created_at DESC)
  WHERE subject_user_id IS NOT NULL;
CREATE INDEX modactions_report_idx     ON moderation_actions (report_id) WHERE report_id IS NOT NULL;

CREATE TRIGGER reports_set_updated_at BEFORE UPDATE ON reports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The API creates and removes a member's own blocks, files reports and writes automated holds; the worker
-- erases blocks and report notes (J-10) and records held images (J-12, D-P10-24); staff read only until P14
-- adds their decisions.
GRANT SELECT, INSERT, DELETE ON blocks TO tatva_app, tatva_worker;
GRANT SELECT ON blocks TO tatva_admin;
GRANT SELECT, INSERT, UPDATE ON reports TO tatva_app, tatva_worker;
GRANT SELECT ON reports TO tatva_admin;
GRANT SELECT, INSERT ON moderation_actions TO tatva_app, tatva_worker;
GRANT SELECT ON moderation_actions TO tatva_admin;
GRANT UPDATE (moderation_hidden_at) ON messages TO tatva_app;
