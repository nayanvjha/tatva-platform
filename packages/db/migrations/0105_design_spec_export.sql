-- 0105 design specification PDF (AI3-08, TATVA-DOCS/43-TATVA-AI-3). The "Spec" tab's PDF is made by
-- the existing J-41 export job on `redesign_exports`, as a new kind `spec_pdf`, on the project's
-- current redesign version (the row needs one, as every export row does).
-- * `spec`: the specification exactly as the API built it when the member asked, so the PDF prints
--   what the member saw and the row keeps what was issued (as 0095 keeps the output level). Only a
--   `spec_pdf` row holds one; the sweep removes the row after 30 minutes like every export.
-- * No new table, so the account deletion job (`DELETE FROM redesign_exports WHERE
--   requested_by_user_id`) already removes these rows.
-- Additive only. Rollback: drop the column and restore the old kind check (no `spec_pdf` rows).

ALTER TABLE redesign_exports DROP CONSTRAINT redesign_exports_kind_ck;
ALTER TABLE redesign_exports ADD CONSTRAINT redesign_exports_kind_ck
  CHECK (kind IN ('image', 'before_after', 'spec_pdf'));

ALTER TABLE redesign_exports ADD COLUMN spec jsonb;
ALTER TABLE redesign_exports ADD CONSTRAINT redesign_exports_spec_ck
  CHECK ((kind = 'spec_pdf') = (spec IS NOT NULL));
