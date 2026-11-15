import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  IdeasQuery,
  IdeasSearchBody,
  type IdeaDetail,
  type IdeaList,
  type IdeasSearchResult,
  type RecentIdeas,
  type RelatedIdeas,
  type TrendingIdeas,
} from '@tatva/contracts';
import type { ActorRequest } from '../../common/access/access.guard';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { clientIp } from '../../common/http/client-ip';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ENV, type Env } from '../../config/env';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { IdeasSearchService } from './ideas-search.service';
import { IdeasService } from './ideas.service';

/** Guests and every signed-in role read Ideas (Canvas rule 1; prompt 05 section 8.4). */
const OPTIONAL = { realm: 'app', auth: 'optional' } as const;
/** EC-007: a member's own history; restricted accounts still read and clear it. */
const READ_SESSION = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE_SESSION = READ_SESSION;

/**
 * L-IDEAS (prompt 05 section 8.2): 300 per minute per member. A guest also passes the stricter
 * per-IP bucket L-IDEAS-G (60 per minute), checked in the handler because one route has one policy.
 */
const L_IDEAS = {
  id: 'L-IDEAS',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_member_per_min',
} as const;
const L_IDEAS_DETAIL = {
  id: 'L-IDEAS-D',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_detail_per_min',
} as const;

/** MB-5 search: 300 per minute per member; guests also pass a per-IP bucket (60) in the handler. */
const L_IDEAS_SEARCH = {
  id: 'L-IDEAS-S',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_search_member_per_min',
} as const;
/** MB-5 related rail: 120 per minute. */
const L_IDEAS_RELATED = {
  id: 'L-IDEAS-R',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_related_per_min',
} as const;

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('IDEA_NOT_FOUND') });

/** Ideas (Batch A18): MB-4 feed and detail, MB-5 search and related. */
@Controller('ideas')
export class IdeasController {
  private readonly forwardSecret: Buffer | null;

  constructor(
    private readonly ideas: IdeasService,
    private readonly search: IdeasSearchService,
    private readonly limiter: RateLimitService,
    private readonly settings: SettingsService,
    @Inject(ENV) env: Env,
  ) {
    this.forwardSecret = env.WEB_FORWARD_SECRET
      ? Buffer.from(env.WEB_FORWARD_SECRET, 'base64')
      : null;
  }

  @Get()
  @Access(OPTIONAL)
  @RateLimit(L_IDEAS)
  async list(
    @Query(new ZodPipe(IdeasQuery)) query: IdeasQuery,
    @Req() req: ActorRequest,
  ): Promise<IdeaList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    // A cursor from a search answer continues that search (prompt 06 section 8.4); it carries its
    // own filters, so a filter in the query string with it is refused like any other mismatch.
    if (query.cursor && this.search.isSearchCursor(query.cursor)) {
      const { cursor, limit, ...filters } = query;
      if (Object.values(filters).some((v) => v !== undefined)) {
        throw new ApiError('INVALID_CURSOR');
      }
      return this.search.continueSearch(req.actor, cursor, limit);
    }
    return this.ideas.list(req.actor, query);
  }

  /** C-03 search. The text travels only in this body (MVP-D-077); it is never logged. */
  @Post('search')
  @HttpCode(200)
  @Access(OPTIONAL)
  @RateLimit(L_IDEAS_SEARCH)
  async searchIdeas(
    @Body(new ZodPipe(IdeasSearchBody)) body: IdeasSearchBody,
    @Req() req: ActorRequest,
  ): Promise<IdeasSearchResult> {
    if (req.actor?.kind !== 'user') {
      await this.guestBucket(req, 'L-IDEAS-SG', 'ideas_search_guest_per_min');
    }
    return this.search.search(req.actor, body);
  }

  /** EC-007 "Recently viewed": the signed-in member's own Ideas, newest first. */
  @Get('recently-viewed')
  @Access(READ_SESSION)
  @RateLimit(L_IDEAS)
  recentlyViewed(@CurrentUser() actor: UserActor): Promise<RecentIdeas> {
    return this.ideas.recentlyViewed(actor.userId);
  }

  /** EC-007: the member clears their own "Recently viewed". */
  @Delete('recently-viewed')
  @HttpCode(204)
  @Access(WRITE_SESSION)
  @RateLimit(L_IDEAS)
  async clearRecentlyViewed(@CurrentUser() actor: UserActor): Promise<void> {
    await this.ideas.clearRecentlyViewed(actor.userId);
  }

  /** EC-007 "Trending": what the most different people saved or opened lately; may be empty. */
  @Get('trending')
  @Access(OPTIONAL)
  @RateLimit(L_IDEAS)
  async trending(@Req() req: ActorRequest): Promise<TrendingIdeas> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.ideas.trending(req.actor);
  }

  /** C-02 related rail: four tiers, at most 8 (21/08 B.2). */
  @Get(':id/related')
  @Access(OPTIONAL)
  @RateLimit(L_IDEAS_RELATED)
  related(@Param('id', uuid) id: string, @Req() req: ActorRequest): Promise<RelatedIdeas> {
    return this.search.related(req.actor, id);
  }

  @Get(':id')
  @Access(OPTIONAL)
  @RateLimit(L_IDEAS_DETAIL)
  detail(@Param('id', uuid) id: string, @Req() req: ActorRequest): Promise<IdeaDetail> {
    return this.ideas.detail(req.actor, id);
  }

  private async guestBucket(
    req: ActorRequest,
    id = 'L-IDEAS-G',
    setting = 'ideas_guest_per_ip_min',
  ): Promise<void> {
    const limits = (await this.settings.get(
      SETTING.rateLimits.key,
      SETTING.rateLimits.schema,
    )) as Record<string, unknown>;
    const value = limits[setting];
    const limit = typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 60;
    const result = await this.limiter.consume(
      { id, limit, windowS: 60 },
      `ip:${clientIp(req, this.forwardSecret)}`,
    );
    if (!result.allowed) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: result.retryAfterS }, undefined, {
        'Retry-After': String(result.retryAfterS),
      });
    }
  }
}
