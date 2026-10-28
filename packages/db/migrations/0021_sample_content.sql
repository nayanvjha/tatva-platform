-- 0021 sample content: the first-open release (TATVA-DOCS/23-APP-UI-AUDIT/00_AUDIT_AND_PLAN.md Part 2,
-- founder decisions D1 and D2; D-FO-01 to D-FO-03 in docs/decision-log.md).
-- * `professionals.is_sample`: true only for the clearly labelled sample professionals the staging-only
--   seed writes (packages/db/src/sample-content). Every public shape that shows a professional or their
--   work carries it as `is_sample`, so the app and the web can label the card, profile and project.
--   Real professionals are false by default; no code path sets it except that seed.
-- * The `ideas` view gains `is_sample` as its last column (CREATE OR REPLACE VIEW only allows appended
--   columns) and accepts one more photo source: a Tatva-owned file of a sample professional. Sample
--   photos are Tatva's own assets (D2), stored honestly as `source_kind = 'tatva_owned'` with a complete
--   rights record, never relabelled as a member upload (D-FO-03). For every row with `is_sample = false`
--   the view is exactly 0017's rule, so production, which never holds a sample, is unchanged.
-- Expand-only: a defaulted column, a partial index, a view with an appended column. Forward-only.

ALTER TABLE professionals
  ADD COLUMN is_sample boolean NOT NULL DEFAULT false;

-- The seed's remove step and the staff checks find samples by this index; it stays empty in production.
CREATE INDEX professionals_sample_idx ON professionals (id) WHERE is_sample;

CREATE OR REPLACE VIEW ideas AS
SELECT e.idea_id, e.file_id, e.project_id, e.professional_id, e.owner_user_id, e.category_id, e.locality_id,
       e.room_type, e.caption, e.sort_order, e.pair_role, e.pair_key, e.published_at,
       (row_number() OVER (PARTITION BY e.project_id
                               ORDER BY e.is_cover DESC, e.sort_order, e.idea_id) = 1) AS is_main,
       max(e.published_at) OVER (PARTITION BY e.professional_id)          AS pro_newest,
       e.is_sample
  FROM (
    SELECT pi.id                                AS idea_id,
           pi.file_id,
           pi.project_id,
           pp.professional_id,
           pr.user_id                           AS owner_user_id,
           pp.category_id,
           pp.locality_id,
           COALESCE(pi.room_type, pp.room_type) AS room_type,
           pi.caption,
           pi.sort_order,
           pi.pair_role,
           pi.pair_key,
           pp.published_at,
           (pi.id = pp.cover_image_id)          AS is_cover,
           pr.is_sample
      FROM portfolio_images pi
      JOIN portfolio_projects pp ON pp.id = pi.project_id
      JOIN professionals     pr ON pr.id = pp.professional_id
      JOIN users              u ON u.id  = pr.user_id
      JOIN files              f ON f.id  = pi.file_id
     WHERE -- the P8 public image and professional rule (imagePublicSql, professionalPublicSql)
           f.scan_status = 'clean'
       AND f.exif_stripped
       AND f.moderation_status = 'approved'
       AND f.deleted_at IS NULL
       AND pi.moderation_hidden_at IS NULL
       AND pp.status = 'published'
       AND pp.deleted_at IS NULL
       AND pp.moderation_hidden_at IS NULL
       AND pr.deleted_at IS NULL
       AND u.status = 'active'
       AND pr.verification_status = 'verified'
       AND (EXISTS (SELECT 1 FROM categories vis_c
                     WHERE vis_c.status = 'active' AND vis_c.id = pr.primary_category_id)
         OR EXISTS (SELECT 1 FROM professional_categories vis_pc
                      JOIN categories vis_c2 ON vis_c2.id = vis_pc.category_id
                     WHERE vis_pc.professional_id = pr.id AND vis_c2.status = 'active'))
           -- Ideas only
       AND pp.published_at IS NOT NULL
       AND pp.show_in_ideas
       AND pp.ai_edited = false                              -- A2 default: AI-edited projects excluded (D-MB4-03)
       AND pi.ideas_excluded_at IS NULL
       AND (pi.pair_role IS NULL OR pi.pair_role = 'after')  -- never the "before" half
       AND (f.source_kind = 'user_upload'                    -- never an AI or licensed file (OD-01, AI rule 7);
            OR (pr.is_sample AND f.source_kind = 'tatva_owned'))  -- Tatva-owned only for labelled samples (D-FO-03)
  ) e;

-- The 0017 grant on the view survives CREATE OR REPLACE; repeated so this file states it.
GRANT SELECT ON ideas TO tatva_app, tatva_admin, tatva_worker, tatva_ai;
