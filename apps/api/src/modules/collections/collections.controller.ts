import { Controller, Get, Header, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  CollectionItemsQuery,
  CollectionListQuery,
  TaxonomyNodesQuery,
  type CollectionDetailResponse,
  type CollectionItemDetail,
  type CollectionItemsResponse,
  type CollectionListResponse,
  type TaxonomyNodeTree,
} from '@tatva/contracts';
import { z } from 'zod';
import { Access, Public } from '../../common/access/access.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CollectionsService } from './collections.service';

const OPTIONAL = { realm: 'app', auth: 'optional' } as const;
const itemId = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('COLLECTION_ITEM_NOT_FOUND') });
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80);

/**
 * G-05 collections reads (API_PLAN section 2). The node tree is public and cacheable; list and
 * detail take an optional session (a later prompt adds the viewer's saves). Per-address buckets,
 * as the other public reads (L-30 default sizes, 08 section 1.13).
 */
@Controller()
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Get('taxonomy/nodes')
  @Public()
  @RateLimit({ id: 'taxonomy.nodes', limit: 120, windowS: 60, key: 'ip' })
  @Header('Cache-Control', 'public, max-age=60')
  nodes(@Query(new ZodPipe(TaxonomyNodesQuery)) q: TaxonomyNodesQuery): Promise<TaxonomyNodeTree> {
    return this.collections.tree(q);
  }

  @Get('collections')
  @Access(OPTIONAL)
  @RateLimit({ id: 'collections.list', limit: 120, windowS: 60, key: 'ip' })
  list(@Query(new ZodPipe(CollectionListQuery)) q: CollectionListQuery): Promise<CollectionListResponse> {
    return this.collections.list(q);
  }

  // Registered before `collections/:slug` so "items" is never read as a collection slug.
  @Get('collections/items/:id')
  @Access(OPTIONAL)
  @RateLimit({ id: 'collections.item', limit: 120, windowS: 60, key: 'ip' })
  item(@Param('id', itemId) id: string): Promise<CollectionItemDetail> {
    return this.collections.item(id);
  }

  @Get('collections/:slug')
  @Access(OPTIONAL)
  @RateLimit({ id: 'collections.read', limit: 120, windowS: 60, key: 'ip' })
  detail(
    @Param('slug', new ZodPipe(slug)) s: string,
    @Query(new ZodPipe(CollectionItemsQuery)) q: CollectionItemsQuery,
  ): Promise<CollectionDetailResponse> {
    return this.collections.detail(s, q);
  }

  @Get('collections/:slug/items')
  @Access(OPTIONAL)
  @RateLimit({ id: 'collections.items', limit: 120, windowS: 60, key: 'ip' })
  items(
    @Param('slug', new ZodPipe(slug)) s: string,
    @Query(new ZodPipe(CollectionItemsQuery)) q: CollectionItemsQuery,
  ): Promise<CollectionItemsResponse> {
    return this.collections.items(s, q);
  }
}
