-- 0028 Studio search and speed (Track C Part 2, TATVA-DOCS/17-BUILD-ROADMAP/phases/TC2-PLAN.md section 4).
-- * D-TC-21: the Ideas eligibility rule moves, unchanged, into its own view `ideas_eligible` (the 0021
--   inner query, copied verbatim). `ideas` is rebuilt over it with exactly the same columns, in the same
--   order, and the same two windows, so every existing read is unchanged. The rule is still written once.
--   Why: a filter on one photo cannot pass the window functions, so any read that joined `ideas` ranked
--   every eligible photo (backlog C-BL-01). Reads that need eligibility but not the published order (the
--   Studio feed, detail and related, D-TC-12) now check `ideas_eligible` for their own rows only.
-- * D-TC-13: Studio search text. `studio_search_text(design)` builds it from the title, summary, Studio
--   category name and the project's search text, lowercased; curation writes and the staging seed call
--   it. Existing rows are backfilled here. A trigram index serves `POST /studio/search` (TC2.3).
-- Expand-only: a new view, a redefined view with identical columns, a function, an index. Forward-only.

CREATE VIEW ideas_eligible AS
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
;

CREATE OR REPLACE VIEW ideas AS
SELECT e.idea_id, e.file_id, e.project_id, e.professional_id, e.owner_user_id, e.category_id, e.locality_id,
       e.room_type, e.caption, e.sort_order, e.pair_role, e.pair_key, e.published_at,
       (row_number() OVER (PARTITION BY e.project_id
                               ORDER BY e.is_cover DESC, e.sort_order, e.idea_id) = 1) AS is_main,
       max(e.published_at) OVER (PARTITION BY e.professional_id)          AS pro_newest,
       e.is_sample
  FROM ideas_eligible e;

GRANT SELECT ON ideas, ideas_eligible TO tatva_app, tatva_admin, tatva_worker, tatva_ai;

CREATE FUNCTION studio_search_text(p_design uuid) RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT lower(concat_ws(' ', d.title, d.summary, c.name, pp.search_text))
    FROM studio_designs d
    JOIN studio_categories c ON c.id = d.category_id
    LEFT JOIN portfolio_images pi ON pi.id = d.portfolio_image_id
    LEFT JOIN portfolio_projects pp ON pp.id = pi.project_id
   WHERE d.id = p_design
$$;

UPDATE studio_designs SET search_text = coalesce(studio_search_text(id), '');

CREATE INDEX studio_designs_search_trgm_idx ON studio_designs USING gin (search_text gin_trgm_ops);
