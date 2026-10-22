import type { DiscoveryMatch, DiscoverySuggestions } from '@tatva/contracts';
import { categoryListedSql, professionalPublicSql } from '@tatva/db';
import type { Sql } from 'postgres';
import { countMatches, type DiscoveryFilter, type TextMatch } from './query';

/**
 * `meta.match` for a text search (08 §2.5): the kind and id of the best single match among the
 * active category, service and locality names similar to the text and the names of the public
 * professionals in scope. Ties go to category, then service, then locality, then name. Names
 * come through the trigram index (`<%`, threshold set by `setTextThresholds`).
 */
export async function textMatch(sql: Sql, text: TextMatch): Promise<DiscoveryMatch> {
  const [row] = await sql<{ kind: DiscoveryMatch['matched_kind']; id: string | null }[]>`
    WITH best AS (
      (SELECT 'category' AS kind, c.id, similarity(lower(c.name), ${text.q}) AS s, 1 AS rank
         FROM categories c WHERE c.status = 'active'
        ORDER BY s DESC, c.sort_order LIMIT 1)
      UNION ALL
      (SELECT 'service', sv.id, similarity(lower(sv.name), ${text.q}), 2
         FROM services sv WHERE sv.active
        ORDER BY 3 DESC, sv.sort_order LIMIT 1)
      UNION ALL
      (SELECT 'locality', l.id, similarity(lower(l.name), ${text.q}), 3
         FROM localities l WHERE l.active
        ORDER BY 3 DESC, l.sort_order LIMIT 1)
      UNION ALL
      (SELECT 'professional_name', NULL::uuid, coalesce(max(word_similarity(${text.q}, pr.search_text)), 0), 4
         FROM professionals pr JOIN users u ON u.id = pr.user_id
        WHERE ${text.q} <% pr.search_text
          AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}))
    SELECT kind, id FROM best
     WHERE s >= CASE WHEN kind = 'professional_name' THEN ${text.wordSimilarity}::float8
                     ELSE ${text.similarity}::float8 END
     ORDER BY s DESC, rank
     LIMIT 1`;
  const kind = row?.kind ?? 'none';
  return {
    matched_kind: kind,
    matched_category_id: kind === 'category' ? (row?.id ?? null) : null,
    matched_service_id: kind === 'service' ? (row?.id ?? null) : null,
    matched_locality_id: kind === 'locality' ? (row?.id ?? null) : null,
  };
}

/** `meta.match` for the structured list: the filter given, category first (08 §2.5). */
export function filterMatch(f: DiscoveryFilter): DiscoveryMatch {
  if (f.categoryId) {
    return {
      matched_kind: 'category',
      matched_category_id: f.categoryId,
      matched_service_id: null,
      matched_locality_id: null,
    };
  }
  if (f.localityIds.length > 0) {
    return {
      matched_kind: 'locality',
      matched_category_id: null,
      matched_service_id: null,
      matched_locality_id: f.localityIds[0]!,
    };
  }
  return {
    matched_kind: 'none',
    matched_category_id: null,
    matched_service_id: null,
    matched_locality_id: null,
  };
}

/**
 * Zero results never dead-end (DISCOVERY-008, MVP-D-058, D-P8-10): up to five other listed
 * categories with public professionals in the requested localities (or all Gurugram), by that
 * count then `sort_order`; and `all_gurugram`, the count for the same category and text without
 * the locality filter (null when no locality was given). Nearby localities are LATER.
 */
export async function suggestions(
  sql: Sql,
  f: DiscoveryFilter,
  minPublic: number,
): Promise<DiscoverySuggestions> {
  const inLocalities =
    f.localityIds.length === 0
      ? sql``
      : sql`AND EXISTS (SELECT 1 FROM professional_localities sl
                        WHERE sl.professional_id = pr.id
                          AND sl.locality_id = ANY(${f.localityIds as string[]}::uuid[]))`;
  const related = await sql<{ id: string; slug: string; name: string; count: number }[]>`
    WITH members AS (
      SELECT primary_category_id AS category_id, id AS professional_id FROM professionals
      UNION
      SELECT category_id, professional_id FROM professional_categories)
    SELECT c.id, c.slug, c.name, count(DISTINCT pr.id)::int AS count
      FROM categories c
      JOIN members m ON m.category_id = c.id
      JOIN professionals pr ON pr.id = m.professional_id
      JOIN users u ON u.id = pr.user_id
     WHERE ${sql.unsafe(categoryListedSql('c', minPublic))}
       AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}
       ${f.categoryId ? sql`AND c.id <> ${f.categoryId}::uuid` : sql``}
       ${inLocalities}
     GROUP BY c.id, c.slug, c.name, c.sort_order
     ORDER BY count DESC, c.sort_order, c.name
     LIMIT 5`;
  const allGurugram =
    f.localityIds.length === 0
      ? null
      : { count: await countMatches(sql, { ...f, localityIds: [] }) };
  return {
    related_categories: related.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      count: r.count,
    })),
    all_gurugram: allGurugram,
  };
}
