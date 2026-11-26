-- 0085 collections: only items with a ready picture (G-07 gap, Track G). The public read rule
-- `collection_items_visible` (0072) now also needs the item's photo to have its processed `display`
-- variant, so a live item never shows the missing-image frame. Every read goes through the view, so
-- pages, facet counts, the thin-page rule (G-06 publish and J-49), the home sections, Trending (J-54)
-- and the `designs` sitemap all leave such an item out until J-12 has made the variant, then show
-- it with no staff step. Same columns in the same order, so `CREATE OR REPLACE` keeps every caller.
-- Rollback: a later migration recreates the view exactly as in 0072 (drop the last condition).
CREATE OR REPLACE VIEW collection_items_visible AS
SELECT ci.id AS item_id, ci.collection_id, ci.position, ci.pinned, ci.spec, ci.made_with_ai,
       ci.created_at AS added_at,
       d.id AS design_id, d.source_kind::text AS source_kind, d.title, d.summary, d.published_at,
       d.category_id, d.portfolio_image_id,
       coalesce(d.file_id, ie.file_id) AS file_id,
       lde.attribution_text, lde.channel::text AS channel, lde.licence_id,
       ie.professional_id
  FROM collection_items ci
  JOIN collections c ON c.id = ci.collection_id
  LEFT JOIN library_assets la ON la.id = ci.library_asset_id
  JOIN studio_designs d ON d.id = coalesce(ci.studio_design_id, la.studio_design_id)
  LEFT JOIN library_designs_eligible lde ON lde.design_id = d.id
  LEFT JOIN ideas_eligible ie ON ie.idea_id = d.portfolio_image_id
 WHERE c.status = 'live'
   AND (c.starts_at IS NULL OR c.starts_at <= now())
   AND (c.ends_at IS NULL OR c.ends_at > now())
   AND d.status = 'published'
   AND d.source_kind <> 'member_post'
   AND (d.source_kind <> 'licensed' OR lde.design_id IS NOT NULL)
   AND (d.source_kind <> 'idea' OR ie.idea_id IS NOT NULL)
   AND (d.source_kind <> 'ai_concept' OR ci.made_with_ai)
   AND EXISTS (SELECT 1 FROM files f
                WHERE f.id = coalesce(d.file_id, ie.file_id) AND f.deleted_at IS NULL AND f.variants ? 'display');
