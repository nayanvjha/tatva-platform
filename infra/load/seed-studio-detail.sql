-- TC5.5 Studio detail load data. LOCAL ONLY, in a throwaway database, after seed-10k.sql,
-- seed-10k-images.sql, seed-10k-search.sql and seed-studio-find.sql. seed-10k gives every
-- professional one project, so "From {first}" (other projects of the same maker) would always be
-- empty. This moves projects with a published Studio design to fewer professionals: the first 60
-- designed projects (by project id) to one busy maker, the next 500 to 100 makers with 5 each. Every
-- moved project keeps its photos, designs and eligibility; the professionals left without a project
-- simply have none.
BEGIN;

WITH designed AS (
  SELECT DISTINCT e.project_id, e.professional_id
    FROM studio_designs d JOIN ideas_eligible e ON e.idea_id = d.portfolio_image_id
   WHERE d.status = 'published' AND d.source_kind = 'idea'
), ranked AS (
  SELECT project_id, professional_id, row_number() OVER (ORDER BY project_id) - 1 AS n FROM designed
), target AS (
  SELECT r.project_id,
         CASE WHEN r.n < 60 THEN (SELECT professional_id FROM ranked WHERE n = 0)
              ELSE (SELECT professional_id FROM ranked x WHERE x.n = 60 + ((r.n - 60) / 5) * 5) END AS to_pro
    FROM ranked r WHERE r.n < 560
)
UPDATE portfolio_projects pp SET professional_id = t.to_pro
  FROM target t WHERE pp.id = t.project_id AND pp.professional_id <> t.to_pro;

COMMIT;
ANALYZE portfolio_projects;
