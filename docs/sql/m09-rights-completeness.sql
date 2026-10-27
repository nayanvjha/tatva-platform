-- MB-6 saved SQL (prompt 07 MB-6-T15; 21/12 M-09 metadata completeness). Read-only.
-- Licensed and Tatva-owned files by whether every required rights field is present (the same
-- lists as packages/core rightsCompleteness). Zero rows until OD-01 admits a second source kind.
WITH req AS (
  SELECT 'licensed'::text AS kind,
         ARRAY['licence_id','source_url','source_id','author','attribution_text','pulled_at','review_due_at'] AS fields
  UNION ALL
  SELECT 'tatva_owned', ARRAY['licence_id','author','model_release']
), checked AS (
  SELECT f.id, f.source_kind::text AS kind, f.moderation_status::text AS moderation,
         ARRAY(SELECT x FROM unnest(r.fields) AS x
                WHERE f.rights IS NULL OR NOT (f.rights ? x) OR f.rights ->> x IN ('', 'null')) AS missing
    FROM files f JOIN req r ON r.kind = f.source_kind::text
)
SELECT kind,
       count(*)                                        AS files,
       count(*) FILTER (WHERE cardinality(missing) = 0) AS complete,
       count(*) FILTER (WHERE cardinality(missing) > 0) AS incomplete,
       round(100.0 * count(*) FILTER (WHERE cardinality(missing) = 0) / greatest(count(*), 1), 2) AS completeness_pct,
       count(*) FILTER (WHERE cardinality(missing) > 0 AND moderation = 'approved') AS incomplete_but_public
  FROM checked
 GROUP BY kind
 ORDER BY kind;
