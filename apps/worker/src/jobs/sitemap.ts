import { SITEMAP_TTL_S, sitemapCacheKey, sitemapEntries, type SitemapKind } from '@tatva/db';
import type { Redis } from 'ioredis';
import type { Sql } from 'postgres';

/**
 * Sitemap refresh (DS §2, SEO-007, SEO-009, D-P8-28; hourly): rebuilds the cached lists the API
 * serves, so a professional who stops being public leaves the sitemap within the hour even if
 * nobody fetched it meanwhile. The API builds a missing list itself.
 */
export const SITEMAP_REFRESH_JOB = 'sitemap-refresh';

const KINDS: SitemapKind[] = ['listings', 'professionals', 'projects'];

export async function runSitemapRefresh(
  sql: Sql,
  valkey: Redis,
): Promise<Record<SitemapKind, number>> {
  const counts = {} as Record<SitemapKind, number>;
  for (const kind of KINDS) {
    const entries = await sitemapEntries(sql, kind);
    await valkey.set(sitemapCacheKey(kind), JSON.stringify(entries), 'EX', SITEMAP_TTL_S);
    counts[kind] = entries.length;
  }
  return counts;
}
