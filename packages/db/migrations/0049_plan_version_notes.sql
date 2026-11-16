-- 0049 plan version notes and alternatives (BF-081 running DS-011). Versions say what made them
-- (`kind`), may carry a note, and a restore names the version it came from. An alternative is a
-- sibling plan in the same project that names the plan and version it was started from.
-- Forward-only and additive: defaults keep every existing row valid (`kind = 'save'`). Versions
-- stay insert-only: no grant changes, and the service has no update or delete path for them.

ALTER TABLE home_plan_versions
  ADD COLUMN note text,
  ADD COLUMN kind text NOT NULL DEFAULT 'save',
  ADD COLUMN restored_from integer,
  ADD CONSTRAINT home_plan_versions_note_ck CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 200),
  ADD CONSTRAINT home_plan_versions_kind_ck CHECK (kind IN ('save', 'autosave', 'restore', 'import', 'duplicate', 'alternative')),
  ADD CONSTRAINT home_plan_versions_restored_ck CHECK (restored_from IS NULL OR restored_from >= 1);

ALTER TABLE home_plans
  ADD COLUMN based_on_plan_id uuid REFERENCES home_plans(id) ON DELETE SET NULL,
  ADD COLUMN based_on_version integer,
  ADD CONSTRAINT home_plans_based_on_version_ck CHECK (based_on_version IS NULL OR based_on_version >= 1);
