import { Controller, Get, Inject, Param } from '@nestjs/common';
import { SitemapKind, sitePageEntries, type SitemapEntries } from '@tatva/contracts';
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
}
