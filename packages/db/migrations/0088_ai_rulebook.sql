-- 0088 Tatva AI rulebook (AI3-03, TATVA-DOCS/43-TATVA-AI-3/TATVA-AI-3-IMPLEMENTATION-PROMPTS.md).
-- A versioned, testable, approvable rule table apart from code and models.
-- * `ai_rules`: one row per (id, version). `kind` = instruction (prompt guidance), constraint (values
--   the design validator reads) or check (validators, none yet). Promotion runs one step at a time:
--   draft, tested, approved, active, retired (the API refuses skips). At most one active version per
--   id (partial unique index). An approved or active row written by staff names its approver.
--   `source_kind` says who wrote the row: the reviewed seed, staff, or an AI suggestion (which the
--   API only ever inserts as a draft).
-- * `ai_rule_tests`: stored cases for one rule version and their last result.
-- Seed 093 copies the live clearance rules from packages/design/src/rules.ts as version 1, active.
-- Rollback: DROP TABLE ai_rule_tests, ai_rules; DROP TYPE ai_rule_source_kind, ai_rule_status,
--           ai_rule_confidence, ai_rule_basis, ai_rule_kind, ai_rule_domain.

CREATE TYPE ai_rule_domain AS ENUM ('architecture', 'interior', 'exterior', 'furniture', 'wall',
  'ceiling', 'lighting', 'decor', 'materials', 'spatial', 'engineering', 'manufacturing');
CREATE TYPE ai_rule_kind AS ENUM ('instruction', 'constraint', 'check');
CREATE TYPE ai_rule_basis AS ENUM ('measured', 'standard', 'drawing', 'expert', 'assumption');
CREATE TYPE ai_rule_confidence AS ENUM ('low', 'medium', 'high');
CREATE TYPE ai_rule_status AS ENUM ('draft', 'tested', 'approved', 'active', 'retired');
CREATE TYPE ai_rule_source_kind AS ENUM ('seed', 'staff', 'ai');

CREATE TABLE ai_rules (
  id                  text                NOT NULL,
  version             integer             NOT NULL,
  domain              ai_rule_domain      NOT NULL,
  kind                ai_rule_kind        NOT NULL,
  title               text                NOT NULL,
  description         text                NOT NULL DEFAULT '',
  intended_behaviour  text                NOT NULL DEFAULT '',
  value               jsonb               NOT NULL DEFAULT '{}'::jsonb,
  applies_to          jsonb               NOT NULL DEFAULT '{}'::jsonb,
  source              text                NOT NULL,
  basis               ai_rule_basis       NOT NULL,
  confidence          ai_rule_confidence  NOT NULL,
  status              ai_rule_status      NOT NULL DEFAULT 'draft',
  source_kind         ai_rule_source_kind NOT NULL DEFAULT 'staff',
  created_by          uuid                REFERENCES staff(id) ON DELETE SET NULL,
  approved_by         uuid                REFERENCES staff(id) ON DELETE SET NULL,
  approved_at         timestamptz,
  approver_note       text,
  created_at          timestamptz         NOT NULL DEFAULT now(),
  updated_at          timestamptz         NOT NULL DEFAULT now(),
  CONSTRAINT ai_rules_pk PRIMARY KEY (id, version),
  CONSTRAINT ai_rules_id_ck CHECK (id ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' AND length(id) <= 40),
  CONSTRAINT ai_rules_version_ck CHECK (version >= 1),
  CONSTRAINT ai_rules_value_ck CHECK (jsonb_typeof(value) = 'object' AND jsonb_typeof(applies_to) = 'object'),
  -- Staff and AI rows that reached approval name their approver (the seed's live rows predate it).
  CONSTRAINT ai_rules_approver_ck CHECK (
    source_kind = 'seed' OR status IN ('draft', 'tested', 'retired')
    OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE UNIQUE INDEX ai_rules_one_active_uq ON ai_rules (id) WHERE status = 'active';
CREATE INDEX ai_rules_domain_status_idx ON ai_rules (domain, status);
CREATE TRIGGER ai_rules_set_updated_at BEFORE UPDATE ON ai_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ai_rule_tests (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id      text        NOT NULL,
  version      integer     NOT NULL,
  "case"       jsonb       NOT NULL,
  expected     jsonb       NOT NULL,
  last_result  text,
  last_run_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_rule_tests_rule_fk FOREIGN KEY (rule_id, version)
    REFERENCES ai_rules (id, version) ON DELETE CASCADE,
  CONSTRAINT ai_rule_tests_result_ck CHECK (last_result IS NULL OR last_result IN ('pass', 'fail'))
);
CREATE INDEX ai_rule_tests_rule_idx ON ai_rule_tests (rule_id, version);

GRANT SELECT, INSERT, UPDATE ON ai_rules, ai_rule_tests TO tatva_app, tatva_admin;
GRANT SELECT ON ai_rules, ai_rule_tests TO tatva_worker;
GRANT SELECT, INSERT ON ai_rules TO tatva_ai;
