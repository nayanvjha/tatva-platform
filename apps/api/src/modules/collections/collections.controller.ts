import { Body, Controller, Get, Header, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import {
  CollectionItemsQuery,
  CollectionListQuery,
  TaxonomyNodesQuery,
  DesignViewRequest,
  SaveToBoardRequest,
  type CollectionsHome,
  type SaveToBoardResult,
  type CollectionDetailResponse,
  type CollectionItemDetail,
  type CollectionItemsResponse,
  type CollectionListResponse,
  type TaxonomyNodeTree,
} from '@tatva/contracts';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { Access, Public, WebSession } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { BoardsService } from '../boards/boards.service';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CollectionsService } from './collections.service';

const OPTIONAL = { realm: 'app', auth: 'optional' } as const;
/** The board-create step of a save gets its own idempotency key, a UUID derived from the save's key. */
function boardKey(key: string): string {
  const h = createHash('sha256').update(`${key}:board`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const itemId = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('COLLECTION_ITEM_NOT_FOUND') });
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(80);

/**
 * G-05 collections reads (API_PLAN section 2). The node tree is public and cacheable; list and
 * detail take an optional session (a later prompt adds the viewer's saves). Per-address buckets,
 * as the other public reads (L-30 default sizes, 08 section 1.13).
 */
@Controller()
export class CollectionsController {
  constructor(
    private readonly collections: CollectionsService,
    private readonly boards: BoardsService,
  ) {}

  /** G-07: the collections home sections that meet their minimum (07 section 4). */
  @Get('collections/home')
  @Access(OPTIONAL)
  @RateLimit({ id: 'collections.home', limit: 120, windowS: 60, key: 'ip' })
  home(): Promise<CollectionsHome> {
    return this.collections.home();
  }

  /** G-07: one de-duplicated detail view for Trending; a visitor sends a random session id. */
  @Post('collections/items/:id/views')
  @HttpCode(204)
  @Access(OPTIONAL)
  @WebSession()
  @RateLimit({ id: 'collections.view', limit: 60, windowS: 60, key: 'ip' })
  async view(
    @Param('id', itemId) id: string,
    @Body(new ZodPipe(DesignViewRequest)) body: DesignViewRequest,
    @Req() req: ActorRequest,
  ): Promise<void> {
    await this.collections.recordView(req.actor?.kind === 'user' ? req.actor.userId : null, id, body);
  }

  /**
   * G-07: save a design to a board (`board_items`). To the named board, a new one, or the member's
   * most recently edited board (a new "Saved designs" board when they have none). Idempotent by key.
   */
  @Post('collections/items/:id/save')
  @HttpCode(200)
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  @WebSession()
  @RateLimit({ id: 'collections.save', limit: 60, windowS: 60, key: 'user' })
  async save(
    @CurrentUser() actor: UserActor,
    @Param('id', itemId) id: string,
    @Body(new ZodPipe(SaveToBoardRequest)) body: SaveToBoardRequest,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<SaveToBoardResult> {
    const item = await this.collections.boardItemFor(id);
    let boardId = body.board_id;
    if (!boardId) {
      const latest = body.new_board_name ? undefined : (await this.boards.list(actor, { limit: 1 })).data[0];
      boardId =
        latest?.id ??
        (await this.boards.create(actor, { name: body.new_board_name ?? 'Saved designs' }, key ? boardKey(key) : undefined))
          .body.id;
    }
    const added = await this.boards.addItem(actor, boardId, item, key);
    return { board_id: boardId, already_present: added.body.already_present };
  }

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

  // Registered before `collections/:slug` so "items" and "home" are never read as a collection slug.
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
