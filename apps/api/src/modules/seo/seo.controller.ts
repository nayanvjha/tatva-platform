import { Controller, Get, Inject, Param } from '@nestjs/common';
import { designSlug, SitemapKind, sitePageEntries, type SitemapEntries } from '@tatva/contracts';
import {
  type DbHandle,
  SITEMAP_TTL_S,
  sitemapCacheKey,
  sitemapEntries,
  type SitemapEntry,
} from '@tatva/db';
import type { Redis } from 'ioredis';
import { Public } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB, VALKEY } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';

/**
 * `GET /seo/sitemap/{kind}` (08 §2.5, SEO-007): the public paths `apps/web` renders into
 * `/sitemap-*.xml`. The list is cached for an hour in Valkey (the worker refreshes it hourly,
 * D-P8-28, D-P8-69); a missing list is built here. Never an empty list on failure: 503 with
 * `Retry-After` (SEO-007 error states). L-30, the public default.
 */
@Controller('seo/sitemap')
export class SeoController {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly features: FeatureFlagsService,
  ) {}

  @Get(':kind')
  @Public()
  async sitemap(
    @Param('kind', new ZodPipe(SitemapKind)) kind: SitemapKind,
  ): Promise<SitemapEntries> {
    // G-04: the editorial pages and help guides are not rows; which exist depends on one switch,
    // read now (cheap), so a page switched off leaves the sitemap at once. Never cached here.
    if (kind === 'pages' || kind === 'guides') {
      let editorialOn: boolean;
      try {
        editorialOn = await this.features.isOn('site_editorial');
      } catch {
        throw new ApiError('SERVICE_UNAVAILABLE', {}, undefined, { 'Retry-After': '300' });
      }
      return { entries: sitePageEntries(kind, editorialOn) };
    }
    // G-07: collections and designs, only while the public collections are on; never cached here
    // (cheap, and a switch-off or a takedown leaves the sitemap at once).
    if (kind === 'collections' || kind === 'designs') {
      try {
        if (!(await this.features.isOn('design_collections'))) return { entries: [] };
        return { entries: await this.collectionEntries(kind) };
      } catch {
        throw new ApiError('SERVICE_UNAVAILABLE', {}, undefined, { 'Retry-After': '300' });
      }
    }
    const key = sitemapCacheKey(kind);
    const cached = await this.valkey.get(key).catch(() => null);
    if (cached) return { entries: JSON.parse(cached) as SitemapEntry[] };
    let entries: SitemapEntry[];
    try {
      entries = await sitemapEntries(this.db.sql, kind);
    } catch {
      throw new ApiError('SERVICE_UNAVAILABLE', {}, undefined, { 'Retry-After': '300' });
    }
    await this.valkey.set(key, JSON.stringify(entries), 'EX', SITEMAP_TTL_S).catch(() => undefined);
    return { entries };
  }

  /**
   * G-07 (07 sections 11 and 13): live nodes and collections at or above the thin-page rule, their
   * families and the collections home; designs that may be shown now. `lastmod` is the newest real
   * change: the node or collection row, or the newest item published under it.
   */
  private async collectionEntries(kind: 'collections' | 'designs'): Promise<SitemapEntry[]> {
    const iso = (d: unknown) => new Date(d as string).toISOString();
    if (kind === 'designs') {
      const rows = await this.db.sql<{ item_id: string; title: string; at: string }[]>`
        SELECT DISTINCT ON (v.design_id) v.item_id, v.title, greatest(v.published_at, d.updated_at) AS at
          FROM collection_items_visible v JOIN studio_designs d ON d.id = v.design_id
         ORDER BY v.design_id, v.added_at
         LIMIT 50000`;
      return rows.map((r) => ({
        path: `/designs/${r.item_id}/${designSlug(r.title)}`,
        lastmod: iso(r.at),
      }));
    }
    const [min] = await this.db.sql<{ n: number }[]>`
      SELECT coalesce((SELECT (value #>> '{}')::int FROM settings WHERE key = 'collections.min_live_items'), 12) AS n`;
    const nodes = await this.db.sql<{ path: string; family: string; at: string }[]>`
      SELECT CASE WHEN p.id IS NULL THEN n.kind || '/' || n.slug ELSE p.kind || '/' || p.slug || '/' || n.slug END AS path,
             n.kind AS family,
             greatest(n.updated_at, max(v.published_at)) AS at
        FROM taxonomy_nodes n
        LEFT JOIN taxonomy_nodes p ON p.id = n.parent_id
        JOIN collection_item_nodes cin ON cin.node_id = n.id OR cin.node_id IN (SELECT c.id FROM taxonomy_nodes c WHERE c.parent_id = n.id)
        JOIN collection_items_visible v ON v.item_id = cin.item_id
       WHERE n.status = 'live' AND (p.id IS NULL OR p.status = 'live')
       GROUP BY n.id, p.id, p.kind, p.slug
      HAVING count(DISTINCT v.design_id) >= ${min!.n}
       ORDER BY 1`;
    const named = await this.db.sql<{ slug: string; at: string }[]>`
      SELECT c.slug, greatest(c.updated_at, max(v.published_at)) AS at
        FROM collections c JOIN collection_items_visible v ON v.collection_id = c.id
       WHERE c.kind IN ('editorial', 'seasonal')
       GROUP BY c.id
      HAVING count(DISTINCT v.design_id) >= ${min!.n}
       ORDER BY c.slug`;
    const entries: SitemapEntry[] = [];
    const all = [...nodes.map((n) => n.at), ...named.map((c) => c.at)];
    if (all.length)
      entries.push({ path: '/collections', lastmod: iso(all.reduce((a, b) => (a > b ? a : b))) });
    const families = new Map<string, string>();
    for (const n of nodes) {
      const prev = families.get(n.family);
      if (!prev || n.at > prev) families.set(n.family, n.at);
    }
    for (const [f, at] of [...families].sort())
      entries.push({ path: `/collections/${f}`, lastmod: iso(at) });
    for (const n of nodes) entries.push({ path: `/collections/${n.path}`, lastmod: iso(n.at) });
    for (const c of named) entries.push({ path: `/collections/c/${c.slug}`, lastmod: iso(c.at) });
    return entries;
  }
}
