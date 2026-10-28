import type { Sql } from 'postgres';
import { imagePublicSql, professionalPublicSql, projectPublicSql } from './visibility';

/**
 * Sitemap entries (SEO-007, P8-PLAN D-P8-28): the public paths the web renders into
 * `/sitemap-*.xml`, built from the same visibility rules the public routes use, so a listed URL
 * never answers 404 or redirects. Shared by the API route (which caches it) and the worker's
 * hourly refresh. At most 50,000 entries per kind (the sitemap protocol limit per file).
 * Labelled samples (0021, D-FO-05) are never listed, so no search engine is ever told about them.
 */
export type SitemapKind = 'listings' | 'professionals' | 'projects';

export interface SitemapEntry {
  path: string;
  lastmod: string;
}

export const SITEMAP_MAX = 50_000;
/** Valkey key and lifetime of each cached list (1 hour, SEO-007 rule 5, SEO-009). */
export const sitemapCacheKey = (kind: SitemapKind) => `sitemap:v1:${kind}`;
export const SITEMAP_TTL_S = 3_600;

const iso = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export async function sitemapEntries(sql: Sql, kind: SitemapKind): Promise<SitemapEntry[]> {
  // Listing pages are cut (SEO-002, MVP-D-119): nothing to list until they exist.
  if (kind === 'listings') return [];
  if (kind === 'professionals') {
    return sql<SitemapEntry[]>`
      SELECT '/professionals/' || pr.slug AS path,
             ${sql.unsafe(iso('greatest(pr.updated_at, coalesce(pr.last_portfolio_published_at, pr.updated_at))'))}
               AS lastmod
        FROM professionals pr JOIN users u ON u.id = pr.user_id
       WHERE ${sql.unsafe(professionalPublicSql('pr', 'u'))}
         AND NOT pr.is_sample
       ORDER BY pr.slug
       LIMIT ${SITEMAP_MAX}`;
  }
  // A project page answers 404 when no photo is public (D-P8-65), so such projects are left out.
  return sql<SitemapEntry[]>`
    SELECT '/professionals/' || pr.slug || '/work/' || pp.id AS path,
           ${sql.unsafe(iso('pp.updated_at'))} AS lastmod
      FROM portfolio_projects pp
      JOIN professionals pr ON pr.id = pp.professional_id
      JOIN users u ON u.id = pr.user_id
     WHERE ${sql.unsafe(projectPublicSql('pp', 'pr', 'u'))}
       AND ${sql.unsafe(professionalPublicSql('pr', 'u'))}
       AND NOT pr.is_sample
       AND EXISTS (SELECT 1 FROM portfolio_images pi JOIN files f ON f.id = pi.file_id
                    WHERE pi.project_id = pp.id
                      AND ${sql.unsafe(imagePublicSql('pi', 'f', 'pp', 'pr', 'u'))})
     ORDER BY pr.slug, pp.id
     LIMIT ${SITEMAP_MAX}`;
}
