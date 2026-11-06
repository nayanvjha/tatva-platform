// TC4.6 (D-TC-68): the candidate capped style count query for ST-04, measured only. For one active
// Studio category ($1): the newest 1,000 published idea designs whose photo is eligible (the same
// `ideas_eligible` primary-key check the feed uses), counted per active style of the photo's project,
// each count capped at 100 (shown as "100+"). Library designs carry no style, so they are not read.
// Guests only (no block check), as the load runner calls it. Not shipped unless p95 < 50 ms at 20 clients.
export const styleCountsQuery = `
  WITH d AS (
    SELECT e.project_id
      FROM studio_designs d
      JOIN studio_categories c ON c.id = d.category_id AND c.status = 'active'
      CROSS JOIN LATERAL (SELECT i.project_id FROM ideas_eligible i
                           WHERE i.idea_id = d.portfolio_image_id LIMIT 1) e
     WHERE d.status = 'published' AND d.source_kind = 'idea' AND d.published_at IS NOT NULL
       AND c.slug = $1
     ORDER BY d.published_at DESC, d.id DESC
     LIMIT 1000)
  SELECT st.slug::text AS slug, least(count(*), 100)::int AS count
    FROM d
    JOIN portfolio_project_styles ps ON ps.project_id = d.project_id
    JOIN styles st ON st.id = ps.style_id AND st.status = 'active'
   GROUP BY st.slug, st.sort_order
   ORDER BY st.sort_order`;
