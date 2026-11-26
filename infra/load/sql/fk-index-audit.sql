-- TD-03 (G-26 gap): foreign keys with no index that starts with the key's columns. Read-only.
-- A missing index makes a delete or update of the parent row scan the child table, and makes joins
-- from parent to child slow. Each line is a candidate, not an order: small or rarely-joined tables
-- may not need one. Any index added to a large table must use CREATE INDEX CONCURRENTLY outside a
-- migration transaction.
SELECT c.conrelid::regclass::text  AS child_table,
       c.conname                   AS fk_name,
       array_agg(a.attname ORDER BY k.ord)::text AS fk_columns,
       c.confrelid::regclass::text AS parent_table,
       pg_size_pretty(pg_total_relation_size(c.conrelid)) AS child_size
  FROM pg_constraint c
  CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
 WHERE c.contype = 'f'
   AND c.connamespace = 'public'::regnamespace
   AND NOT EXISTS (
     SELECT 1 FROM pg_index i
      WHERE i.indrelid = c.conrelid
        AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
        AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] <@ c.conkey)
 GROUP BY c.conrelid, c.conname, c.confrelid
 ORDER BY pg_total_relation_size(c.conrelid) DESC, 1, 2;
