import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  StudioDesignsQuery,
  StudioFacetsQuery,
  StudioFindBody,
  StudioRelatedQuery,
  StudioSearchBody,
  StudioSuggestQuery,
  StudioPreferences,
  type StudioChipList,
  type StudioFacets,
  type StudioSuggestList,
  type LibraryDesignDetail,
  type StudioCategoryList,
  type StudioCategoryPage,
  type StudioFindResult,
  type StudioFeedList,
  type StudioSearchResult,
  type StudioDesignAttribution,
  type StudioDesignCommunity,
  type StudioDesignDetail,
  type StudioSameMakerList,
  type StudioDesignList,
  type StudioStatus,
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
import { FacetsService } from './facets.service';
import { SearchAidsService } from './search-aids.service';
import { StudioService } from './studio.service';

/** Guests and every signed-in role read the Studio, as they read Ideas (DS-03). */
const OPTIONAL = { realm: 'app', auth: 'optional' } as const;
/** TC-15 (D-EV-03): a member's own Studio choices; a suspended member still reads them. */
const PREFS_READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const PREFS_WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/** L-STUDIO: 300 per minute per member; a guest also passes a per-IP bucket (60) in the handler. */
const L_STUDIO = {
  id: 'L-STUDIO',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'studio_member_per_min',
} as const;
const L_STUDIO_DETAIL = {
  id: 'L-STUDIO-D',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'studio_detail_per_min',
} as const;

/** Studio search (TC2.3): the Ideas search limits, in their own buckets (300 per member, per minute). */
const L_STUDIO_SEARCH = {
  id: 'L-STUDIO-S',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_search_member_per_min',
} as const;

/** Studio find (TC-4b, D-TC-60): the Ideas search member limit, in its own bucket. */
const L_STUDIO_FIND = {
  id: 'L-STUDIO-F',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_search_member_per_min',
} as const;

/** Suggestions (TC-4b, D-TC-65): 240 per member per minute (PROPOSED), its own bucket. */
const L_STUDIO_SUGGEST = {
  id: 'L-STUDIO-SU',
  limit: 240,
  windowS: 60,
  key: 'user',
  limitSetting: 'studio_suggest_member_per_min',
} as const;

/** A category slug in a path: anything malformed is the same 404 as an unknown slug (D-TC-68). */
const CATEGORY_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('STUDIO_DESIGN_NOT_FOUND') });

/** Design Studio Phase 1 Discovery (28-DESIGN-STUDIO doc 09): status, categories, feed, detail. */
@Controller('studio')
export class StudioController {
  private readonly forwardSecret: Buffer | null;

  constructor(
    private readonly studio: StudioService,
    private readonly aids: SearchAidsService,
    private readonly facets: FacetsService,
    private readonly limiter: RateLimitService,
    private readonly settings: SettingsService,
    @Inject(ENV) env: Env,
  ) {
    this.forwardSecret = env.WEB_FORWARD_SECRET
      ? Buffer.from(env.WEB_FORWARD_SECRET, 'base64')
      : null;
  }

  /** Kept apart from `GET /app/flags`, which installed builds parse strictly (DS-05). */
  @Get('status')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  status(): Promise<StudioStatus> {
    return this.studio.status();
  }

  @Get('categories')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async categories(@Req() req: ActorRequest): Promise<StudioCategoryList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.categories();
  }

  /** ST-04 (TC-4b, D-TC-68): one active category with its rooms; its designs come from the feed. */
  @Get('categories/:slug')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async categoryPage(
    @Param('slug') slug: string,
    @Req() req: ActorRequest,
  ): Promise<StudioCategoryPage> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    if (slug.length > 100 || !CATEGORY_SLUG.test(slug)) throw new ApiError('NOT_FOUND');
    return this.studio.categoryPage(slug);
  }

  @Get('designs')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async list(
    @Query(new ZodPipe(StudioDesignsQuery)) query: StudioDesignsQuery,
    @Req() req: ActorRequest,
  ): Promise<StudioDesignList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.list(req.actor, query);
  }

  @Get('designs/:id')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_DETAIL)
  async detail(
    @Param('id', uuid) id: string,
    @Req() req: ActorRequest,
  ): Promise<StudioDesignDetail> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.detail(req.actor, id);
  }

  /**
   * ST-02 from TC-5b (D-TC-78): what the design is, who made it and under which rights, for both
   * kinds. Declared beside the detail; the extra path segment keeps it apart from `designs/:id`.
   */
  @Get('designs/:id/attribution')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_DETAIL)
  async attribution(
    @Param('id', uuid) id: string,
    @Req() req: ActorRequest,
  ): Promise<StudioDesignAttribution> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.attribution(req.actor, id);
  }

  /** ST-02 from TC-5b (D-TC-82): whether the viewer saved it; likes and comments are constants. */
  @Get('designs/:id/community')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_DETAIL)
  async community(
    @Param('id', uuid) id: string,
    @Req() req: ActorRequest,
  ): Promise<StudioDesignCommunity> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.community(req.actor, id);
  }

  /** ST-02 from TC-5b (D-TC-86): more idea designs by the same professional; empty for a library design. */
  @Get('designs/:id/same-maker')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_DETAIL)
  async sameMaker(
    @Param('id', uuid) id: string,
    @Req() req: ActorRequest,
  ): Promise<StudioSameMakerList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.sameMaker(req.actor, id);
  }

  /** TC-15 (D-EV-03): "Real projects only", remembered per member. */
  @Get('preferences')
  @Access(PREFS_READ)
  preferences(@CurrentUser() actor: UserActor): Promise<StudioPreferences> {
    return this.studio.preferences(actor);
  }

  @Put('preferences')
  @Access(PREFS_WRITE)
  @RateLimit(L_STUDIO)
  putPreferences(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(StudioPreferences)) body: StudioPreferences,
  ): Promise<StudioPreferences> {
    return this.studio.putPreferences(actor, body);
  }

  /** ST-01 from TC3.3 (D-TC-46): idea designs and library designs together. */
  @Get('feed')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async feed(
    @Query(new ZodPipe(StudioDesignsQuery)) query: StudioDesignsQuery,
    @Req() req: ActorRequest,
  ): Promise<StudioFeedList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.feed(req.actor, query);
  }

  /** ST-02 for a library design (TC3.3): source name and attribution in place of a maker. */
  @Get('library-designs/:id')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_DETAIL)
  async libraryDetail(
    @Param('id', uuid) id: string,
    @Req() req: ActorRequest,
  ): Promise<LibraryDesignDetail> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.studio.libraryDetail(req.actor, id);
  }

  /** ST-03 search. The text travels only in this body (MVP-D-077); it is never logged. */
  @Post('search')
  @HttpCode(200)
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_SEARCH)
  async search(
    @Body(new ZodPipe(StudioSearchBody)) body: StudioSearchBody,
    @Req() req: ActorRequest,
  ): Promise<StudioSearchResult> {
    if (req.actor?.kind !== 'user') {
      await this.guestBucket(req, 'L-STUDIO-SG', 'ideas_search_guest_per_min');
    }
    return this.studio.search(req.actor, body);
  }

  /**
   * ST-03 from TC-4b (D-TC-60): idea and library designs with chips, or people by business name.
   * The text travels only in this body (MVP-D-077); it is never logged.
   */
  @Post('find')
  @HttpCode(200)
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_FIND)
  async find(
    @Body(new ZodPipe(StudioFindBody)) body: StudioFindBody,
    @Req() req: ActorRequest,
  ): Promise<StudioFindResult> {
    if (req.actor?.kind !== 'user') {
      await this.guestBucket(req, 'L-STUDIO-FG', 'ideas_search_guest_per_min');
    }
    return this.studio.find(req.actor, body);
  }

  /**
   * ST-03 suggestions (TC-4b, D-TC-65): `q` is letters, spaces and hyphens only, so no number can
   * travel in the URL; answers come from Tatva's word lists only.
   */
  @Get('search/suggest')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO_SUGGEST)
  async suggest(
    @Query(new ZodPipe(StudioSuggestQuery)) query: StudioSuggestQuery,
    @Req() req: ActorRequest,
  ): Promise<StudioSuggestList> {
    if (req.actor?.kind !== 'user') {
      await this.guestBucket(req, 'L-STUDIO-SUG', 'studio_suggest_guest_per_ip_min');
    }
    return this.aids.suggest(query.q);
  }

  /** Popular searches as chips (D-TC-66): precomputed by J-37, never counts. */
  @Get('search/popular')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async popular(@Req() req: ActorRequest): Promise<StudioChipList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.aids.popular();
  }

  /** Related searches as chips (D-TC-67): from `search_chip_pairs` only. */
  @Get('search/related')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async related(
    @Query(new ZodPipe(StudioRelatedQuery)) query: StudioRelatedQuery,
    @Req() req: ActorRequest,
  ): Promise<StudioChipList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.aids.related(query.chips);
  }

  /** Material and colour facets (TC4.4, D-TC-69): 404 while `features.studio_facets` is off. */
  @Get('facets')
  @Access(OPTIONAL)
  @RateLimit(L_STUDIO)
  async facetOptions(
    @Query(new ZodPipe(StudioFacetsQuery)) query: StudioFacetsQuery,
    @Req() req: ActorRequest,
  ): Promise<StudioFacets> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.facets.facets(req.actor, query);
  }

  /**
   * L-STUDIO-G: the per-IP guest bucket from `limits.rate.studio_guest_per_ip_min` (60); search uses
   * its own bucket with the Ideas search guest setting.
   */
  private async guestBucket(
    req: ActorRequest,
    id = 'L-STUDIO-G',
    setting = 'studio_guest_per_ip_min',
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
