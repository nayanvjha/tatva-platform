-- 0099 drawing issues with revision letters (Scenario 2 W1.09).
-- * `file_purpose` gains `drawing_issue` (a private issued or stamped drawing PDF). Added first and never
--   used in this file.
-- * `drawing_issues`: one formal issue of one saved plan version: revision letter (A, B, ... skipping I
--   and O, then AA), purpose, the sheet options, and the checks at issue. Rows are never edited by the
--   API (insert and select only); the worker moves the render state. Revision letters are unique per plan.
-- * `drawing_issue_files`: the files of an issue, insert-only: the issued file, and one stamped file per
--   approval. An issued file is never replaced; a stamp is a new file.
-- * `approvals.subject_kind` gains `drawing_issue` (the client's approval of an issue, W0.04).
-- * Erasure: an issue belongs to its plan and goes with it (only the plan owner issues), so account
--   deletion of a plan removes its issues and their file rows; nothing else is deleted with them.
-- * Additive. Rollback: drop the two tables and put the old approvals kind check back while no
--   drawing_issue approval exists. The enum value stays (PostgreSQL cannot drop one).

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'drawing_issue';

CREATE TABLE drawing_issues (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id             uuid        NOT NULL,
  version             integer     NOT NULL,
  home_project_id     uuid        REFERENCES home_projects(id) ON DELETE SET NULL,
  sequence            integer     NOT NULL CHECK (sequence >= 1),
  revision            text        NOT NULL CHECK (revision ~ '^[A-HJ-NP-Z]{1,3}$'),
  purpose             text        NOT NULL
                      CHECK (purpose IN ('information', 'client_approval', 'professional_review', 'construction')),
  note                text        CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 200),
  paper               text        NOT NULL CHECK (paper IN ('A4', 'A3')),
  options             jsonb       NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(options) = 'object'),
  lint_summary        jsonb       NOT NULL CHECK (jsonb_typeof(lint_summary) = 'object'),
  status_at_issue     text        NOT NULL,
  issued_by           uuid        REFERENCES users(id) ON DELETE SET NULL,
  issued_by_name_snapshot text    CHECK (issued_by_name_snapshot IS NULL OR char_length(issued_by_name_snapshot) <= 120),
  render_status       text        NOT NULL DEFAULT 'queued'
                      CHECK (render_status IN ('queued', 'preparing', 'ready', 'failed')),
  failure_reason      text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT drawing_issues_version_fk FOREIGN KEY (plan_id, version)
    REFERENCES home_plan_versions (plan_id, version) ON DELETE CASCADE,
  CONSTRAINT drawing_issues_revision_uq UNIQUE (plan_id, revision),
  CONSTRAINT drawing_issues_sequence_uq UNIQUE (plan_id, sequence)
);
CREATE INDEX drawing_issues_plan_idx ON drawing_issues (plan_id, sequence DESC);

CREATE TABLE drawing_issue_files (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id    uuid        NOT NULL REFERENCES drawing_issues(id) ON DELETE CASCADE,
  role        text        NOT NULL CHECK (role IN ('issued', 'stamped')),
  approval_id uuid        REFERENCES approvals(id) ON DELETE RESTRICT,
  file_id     uuid        NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  page_count  integer     NOT NULL CHECK (page_count >= 1),
  byte_size   integer     NOT NULL CHECK (byte_size >= 1),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT drawing_issue_files_role_ck CHECK ((role = 'stamped') = (approval_id IS NOT NULL))
);
CREATE UNIQUE INDEX drawing_issue_files_issued_uq ON drawing_issue_files (issue_id) WHERE role = 'issued';
CREATE UNIQUE INDEX drawing_issue_files_stamped_uq ON drawing_issue_files (issue_id, approval_id)
  WHERE role = 'stamped';

ALTER TABLE approvals DROP CONSTRAINT approvals_kind_ck;
ALTER TABLE approvals ADD CONSTRAINT approvals_kind_ck
  CHECK (subject_kind IN ('estimate', 'plan_quote', 'execution', 'redesign', 'plan_version', 'design_version',
                          'drawing_issue'));

-- The API issues and reads; it never edits or deletes an issue or its files (AC-08). The worker moves
-- the render state and adds files.
GRANT SELECT, INSERT ON drawing_issues, drawing_issue_files TO tatva_app;
GRANT SELECT, INSERT ON drawing_issue_files TO tatva_worker;
GRANT SELECT ON drawing_issues TO tatva_worker;
GRANT UPDATE (render_status, failure_reason, updated_at) ON drawing_issues TO tatva_worker;
GRANT SELECT ON drawing_issues, drawing_issue_files TO tatva_admin;
