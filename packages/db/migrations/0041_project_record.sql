-- 0041 project record (Track A, Project Record Part 1, PR1.1; TATVA-DOCS/33-PROJECT-RECORD/03 section 1 as
-- corrected by TATVA-DOCS/17-BUILD-ROADMAP/phases/PROJECT-RECORD-PART-1/02-FACTS-DECISIONS-AND-DEFAULTS.md,
-- D-PR1-03, D-PR1-04, D-PR1-07, D-PR1-08, D-PR1-13, D-PR1-14, D-PR1-15). A project is one home job between the
-- homeowner and the professional of one conversation; it holds a versioned, item-wise estimate. No money moves
-- through Tatva: amounts are what the two people agreed, written down. Forward-only, additive. Every person
-- column is `*_user_id` with a foreign key to users, so the deletion diff test sees it. PR-2 and PR-3 add enum
-- values in their own files.

CREATE TYPE project_status AS ENUM ('proposed', 'active', 'handover', 'closed', 'cancelled');
CREATE TYPE project_estimate_status AS ENUM ('draft', 'sent', 'accepted', 'declined', 'superseded', 'withdrawn');
CREATE TYPE project_line_kind AS ENUM ('item', 'labour', 'material', 'service', 'other');
CREATE TYPE project_event_kind AS ENUM (
  'project_proposed', 'estimate_sent', 'estimate_accepted', 'estimate_declined', 'change_sent',
  'change_accepted', 'project_cancelled', 'project_updated');

-- One job. `professional_name` is a snapshot of the business name taken when the first estimate is sent, so
-- the homeowner's copy keeps it after the professional's erasure (F-PR-5 default (a)). The homeowner links one
-- of their own designs (a version) and the professional a board shared in this conversation; both optional.
CREATE TABLE projects (
  id                         uuid           PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id            uuid           NOT NULL REFERENCES conversations(id) ON DELETE RESTRICT,
  homeowner_user_id          uuid           NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  professional_id            uuid           NOT NULL REFERENCES professionals(id) ON DELETE RESTRICT,
  professional_name          text,
  title                      text           NOT NULL,
  status                     project_status NOT NULL DEFAULT 'proposed',
  design_project_id          uuid,
  design_version             integer,
  board_id                   uuid           REFERENCES boards(id) ON DELETE SET NULL,
  accepted_estimate_version  integer,
  accepted_at                timestamptz,
  closed_at                  timestamptz,
  cancelled_at               timestamptz,
  cancel_reason              text,
  cancel_code                text,
  created_by_user_id         uuid           NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at                 timestamptz    NOT NULL DEFAULT now(),
  updated_at                 timestamptz    NOT NULL DEFAULT now(),
  CONSTRAINT projects_design_version_fkey FOREIGN KEY (design_project_id, design_version)
    REFERENCES design_versions (project_id, version) ON DELETE SET NULL,
  CONSTRAINT projects_title_ck        CHECK (char_length(title) BETWEEN 1 AND 80),
  CONSTRAINT projects_pro_name_ck     CHECK (professional_name IS NULL OR char_length(professional_name) BETWEEN 1 AND 120),
  CONSTRAINT projects_design_ck       CHECK ((design_project_id IS NULL) = (design_version IS NULL)),
  CONSTRAINT projects_cancel_reason_ck CHECK (cancel_reason IS NULL OR char_length(cancel_reason) BETWEEN 5 AND 280),
  CONSTRAINT projects_cancel_code_ck  CHECK (cancel_code IS NULL
                                             OR cancel_code IN ('by_homeowner', 'by_professional', 'account_closed')),
  CONSTRAINT projects_cancelled_ck    CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL),
  CONSTRAINT projects_accepted_ck     CHECK (status NOT IN ('active', 'handover', 'closed')
                                             OR (accepted_estimate_version IS NOT NULL AND accepted_at IS NOT NULL)),
  CONSTRAINT projects_closed_ck       CHECK (status <> 'closed' OR closed_at IS NOT NULL)
);
-- At most one open project per conversation at a time (D-PR1-03); earlier ones may be closed or cancelled.
CREATE UNIQUE INDEX projects_open_uq ON projects (conversation_id) WHERE status IN ('proposed', 'active');
CREATE INDEX projects_conversation_idx ON projects (conversation_id);
CREATE INDEX projects_homeowner_idx ON projects (homeowner_user_id, updated_at DESC);
CREATE INDEX projects_professional_idx ON projects (professional_id, updated_at DESC);

CREATE TRIGGER projects_set_updated_at BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- The project's two people are the conversation's pair, always.
CREATE FUNCTION projects_pair_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM conversations c
                  WHERE c.id = NEW.conversation_id
                    AND c.homeowner_user_id = NEW.homeowner_user_id
                    AND c.professional_id = NEW.professional_id) THEN
    RAISE EXCEPTION 'projects_pair_ck: the project people must be the conversation pair'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER projects_pair_guard BEFORE INSERT OR UPDATE OF conversation_id, homeowner_user_id, professional_id
  ON projects FOR EACH ROW EXECUTE FUNCTION projects_pair_guard();

-- Each version of the estimate. Totals are stored and recomputed by the service from the lines (D-PR1-08).
CREATE TABLE project_estimates (
  project_id          uuid                    NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  version             integer                 NOT NULL,
  status              project_estimate_status NOT NULL DEFAULT 'draft',
  payment_terms       text                    NOT NULL DEFAULT '',
  change_reason       text,
  gst_mode            text,
  gst_rate_percent    numeric(4,2),
  subtotal_paise      bigint                  NOT NULL DEFAULT 0,
  gst_paise           bigint,
  total_paise         bigint                  NOT NULL DEFAULT 0,
  sent_at             timestamptz,
  decided_at          timestamptz,
  decided_by_user_id  uuid                    REFERENCES users(id) ON DELETE RESTRICT,
  created_at          timestamptz             NOT NULL DEFAULT now(),
  updated_at          timestamptz             NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, version),
  CONSTRAINT project_estimates_version_ck  CHECK (version BETWEEN 1 AND 999),
  CONSTRAINT project_estimates_terms_ck    CHECK (char_length(payment_terms) <= 2000),
  CONSTRAINT project_estimates_reason_ck   CHECK (change_reason IS NULL OR char_length(change_reason) BETWEEN 5 AND 280),
  CONSTRAINT project_estimates_reason_needed_ck CHECK (version = 1 OR status = 'draft' OR change_reason IS NOT NULL),
  CONSTRAINT project_estimates_gst_mode_ck CHECK (gst_mode IS NULL OR gst_mode IN ('exclusive', 'inclusive')),
  CONSTRAINT project_estimates_gst_rate_ck CHECK (gst_rate_percent IS NULL
                                                  OR (gst_rate_percent BETWEEN 0 AND 28 AND gst_mode IS NOT NULL)),
  CONSTRAINT project_estimates_totals_ck   CHECK (subtotal_paise >= 0 AND total_paise >= 0
                                                  AND (gst_paise IS NULL OR gst_paise >= 0)
                                                  AND (gst_mode IS NOT NULL OR gst_paise IS NULL)),
  CONSTRAINT project_estimates_sent_ck     CHECK (status = 'draft' OR sent_at IS NOT NULL),
  CONSTRAINT project_estimates_decided_ck  CHECK (status NOT IN ('accepted', 'declined')
                                                  OR (decided_at IS NOT NULL AND decided_by_user_id IS NOT NULL))
);
-- One draft per project (D-PR1-13).
CREATE UNIQUE INDEX project_estimates_draft_uq ON project_estimates (project_id) WHERE status = 'draft';

CREATE TRIGGER project_estimates_set_updated_at BEFORE UPDATE ON project_estimates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A version that left draft keeps what was agreed: only its status and dates move. It is never deleted on its
-- own; it goes only with its project (the deletion job), when the project row is already gone.
CREATE FUNCTION project_estimates_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' AND EXISTS (SELECT 1 FROM projects p WHERE p.id = OLD.project_id) THEN
      RAISE EXCEPTION 'project_estimates_frozen: a sent estimate is never deleted'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (
       NEW.project_id IS DISTINCT FROM OLD.project_id OR NEW.version IS DISTINCT FROM OLD.version
    OR NEW.payment_terms IS DISTINCT FROM OLD.payment_terms OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
    OR NEW.gst_mode IS DISTINCT FROM OLD.gst_mode OR NEW.gst_rate_percent IS DISTINCT FROM OLD.gst_rate_percent
    OR NEW.subtotal_paise IS DISTINCT FROM OLD.subtotal_paise OR NEW.gst_paise IS DISTINCT FROM OLD.gst_paise
    OR NEW.total_paise IS DISTINCT FROM OLD.total_paise) THEN
    RAISE EXCEPTION 'project_estimates_frozen: a sent estimate is never edited'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER project_estimates_frozen BEFORE UPDATE OR DELETE ON project_estimates
  FOR EACH ROW EXECUTE FUNCTION project_estimates_frozen();

-- The lines of one version. `line_key` is stable across versions so two versions can be compared line by line.
-- Units are the TB-11 QuotationUnit list as text, so the list can follow contracts (D-PR1-07).
CREATE TABLE project_estimate_lines (
  project_id    uuid              NOT NULL,
  version       integer           NOT NULL,
  line_no       integer           NOT NULL,
  line_key      uuid              NOT NULL DEFAULT gen_random_uuid(),
  room          text,
  kind          project_line_kind NOT NULL DEFAULT 'item',
  label         text              NOT NULL,
  quantity      numeric(12,2)     NOT NULL,
  unit          text              NOT NULL,
  rate_paise    bigint            NOT NULL,
  amount_paise  bigint            NOT NULL,
  spec          jsonb,
  source        jsonb,
  PRIMARY KEY (project_id, version, line_no),
  CONSTRAINT project_estimate_lines_estimate_fkey FOREIGN KEY (project_id, version)
    REFERENCES project_estimates (project_id, version) ON DELETE CASCADE,
  CONSTRAINT project_estimate_lines_key_uq UNIQUE (project_id, version, line_key),
  CONSTRAINT project_estimate_lines_no_ck     CHECK (line_no BETWEEN 1 AND 300),
  CONSTRAINT project_estimate_lines_room_ck   CHECK (room IS NULL OR char_length(room) BETWEEN 1 AND 60),
  CONSTRAINT project_estimate_lines_label_ck  CHECK (char_length(label) BETWEEN 1 AND 120),
  CONSTRAINT project_estimate_lines_qty_ck    CHECK (quantity > 0 AND quantity <= 1000000),
  CONSTRAINT project_estimate_lines_unit_ck   CHECK (unit IN ('nos', 'set', 'lot', 'sq_ft', 'running_ft', 'sq_m',
                                                              'running_m', 'point')),
  CONSTRAINT project_estimate_lines_rate_ck   CHECK (rate_paise BETWEEN 0 AND 10000000000),
  CONSTRAINT project_estimate_lines_amount_ck CHECK (amount_paise = round(quantity * rate_paise)),
  CONSTRAINT project_estimate_lines_spec_ck   CHECK (spec IS NULL OR jsonb_typeof(spec) = 'object'),
  CONSTRAINT project_estimate_lines_source_ck CHECK (source IS NULL OR (jsonb_typeof(source) = 'object'
                                                     AND source->>'kind' IN ('design', 'quotation')))
);

-- Lines change only while their version is a draft. A cascade from a deleted estimate (its row already gone)
-- passes.
CREATE FUNCTION project_estimate_lines_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  st project_estimate_status;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT e.status INTO st FROM project_estimates e
     WHERE e.project_id = OLD.project_id AND e.version = OLD.version;
    IF FOUND AND st <> 'draft' THEN
      RAISE EXCEPTION 'project_estimate_lines_frozen: lines of a sent estimate never change'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT e.status INTO st FROM project_estimates e
     WHERE e.project_id = NEW.project_id AND e.version = NEW.version;
    IF FOUND AND st <> 'draft' THEN
      RAISE EXCEPTION 'project_estimate_lines_frozen: lines of a sent estimate never change'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER project_estimate_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON project_estimate_lines
  FOR EACH ROW EXECUTE FUNCTION project_estimate_lines_frozen();

-- Append-only history of the project. `actor_user_id` is NULL for an event the system made.
CREATE TABLE project_events (
  id             uuid               PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid               NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind           project_event_kind NOT NULL,
  actor_user_id  uuid               REFERENCES users(id) ON DELETE RESTRICT,
  payload        jsonb              NOT NULL DEFAULT '{}'::jsonb,
  message_id     uuid               REFERENCES messages(id) ON DELETE SET NULL,
  created_at     timestamptz        NOT NULL DEFAULT now(),
  CONSTRAINT project_events_payload_ck CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX project_events_project_idx ON project_events (project_id, created_at);

-- As pro_documents (0037): the API reads and writes behind the pair predicate; staff read for support only
-- (ADM-PR-01); the worker erases and cancels with the account. History is append-only for the API.
GRANT SELECT, INSERT, UPDATE ON projects TO tatva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON project_estimates, project_estimate_lines TO tatva_app;
GRANT SELECT, INSERT ON project_events TO tatva_app;
GRANT SELECT ON projects, project_estimates, project_estimate_lines, project_events TO tatva_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON projects, project_estimates, project_estimate_lines, project_events
  TO tatva_worker;
