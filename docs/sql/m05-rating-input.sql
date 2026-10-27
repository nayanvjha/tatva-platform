-- MB-7 saved SQL (21/12 section 1 M-05, rating input): the stratification the rating rounds draw
-- from (main photos per room type) and the share of eligible photos carrying an active style, so
-- the rater pool sees whether a style-based preference profile can be rated at all. Read-only.
-- The ratings themselves are human (pilot/related-v1, pilot/related-v2), not SQL.
SELECT coalesce(i.room_type::text, '(none)')                                   AS room_type,
       count(*) FILTER (WHERE i.is_main)                                       AS main_photos,
       count(*)                                                                AS photos,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM portfolio_project_styles ps JOIN styles st ON st.id = ps.style_id
          WHERE ps.project_id = i.project_id AND st.status = 'active'))         AS with_active_style
  FROM ideas i
 GROUP BY 1
 ORDER BY 1;
