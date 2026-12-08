-- MVP-T8: every private purpose that is never shown publicly may be stored as `not_applicable`.
-- 0006 allowed it only for verification, message and data_export, so the files service's
-- `NOT_MODERATED` purposes added later (site_photo 0058, plan_input 0069, spec_sample 0111,
-- project_evidence 0115) were refused on insert, and J-12 could not settle a processed file of the
-- server-only purposes either. Public purposes (cover, portfolio), library and design assets, and
-- the member pictures J-12 leaves pending stay moderated. A public row still needs `approved`
-- (files_public_clean_ck), so `not_applicable` can never be shown publicly.
-- Wider than before: every existing row satisfies it.
-- Rollback (only while no row uses a newly allowed purpose with not_applicable):
--   ALTER TABLE files DROP CONSTRAINT files_not_moderated_ck, ADD CONSTRAINT files_not_moderated_ck
--     CHECK (moderation_status <> 'not_applicable' OR purpose IN ('verification', 'message', 'data_export'));

ALTER TABLE files
  DROP CONSTRAINT files_not_moderated_ck,
  ADD CONSTRAINT files_not_moderated_ck CHECK (
    moderation_status <> 'not_applicable' OR purpose IN (
      'verification', 'message', 'data_export',
      'site_photo', 'plan_input', 'spec_sample', 'project_evidence',
      'board_export', 'plan_export', 'redesign_export', 'canvas_export', 'project_export',
      'drawing_issue', 'ai_master'
    )
  );
