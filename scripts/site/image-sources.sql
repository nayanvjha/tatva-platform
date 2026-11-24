-- G-04 acceptance 2: stored images the public site may show, with their recorded source.
-- Run: psql "$DATABASE_URL" -f scripts/site/image-sources.sql
-- 1. Professionals' public images (published, not hidden, rights confirmed).
SELECT 'professional' AS kind, f.id AS file_id, pr.slug AS owner,
       'Professional, rights confirmed ' || to_char(pp.rights_confirmed_at, 'YYYY-MM-DD') AS source
  FROM portfolio_images pi
  JOIN portfolio_projects pp ON pp.id = pi.project_id
  JOIN professionals pr ON pr.id = pp.professional_id
  JOIN files f ON f.id = pi.file_id
 WHERE pp.status = 'published'
   AND pp.moderation_hidden_at IS NULL
   AND pp.rights_confirmed_at IS NOT NULL
UNION ALL
-- 2. Profile covers.
SELECT 'cover', f.id, pr.slug, 'Professional profile cover'
  FROM professionals pr JOIN files f ON f.id = pr.cover_file_id
UNION ALL
-- 3. Content library images (product captures are channel tatva_editorial).
SELECT 'library', la.file_id, cs.name, cs.channel::text || ', ' || cl.licence_type
  FROM library_assets la
  JOIN content_sources cs ON cs.id = la.source_id
  JOIN content_licences cl ON cl.id = la.licence_id
 WHERE la.file_id IS NOT NULL
ORDER BY 1, 3;
-- 4. AI output on the site: none. No showcase consent exists yet (G-04 record, options note);
--    any future demo must come from ai_runs with provider <> 'fake' and status 'done'.
