import { Controller, Get, Inject, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { IdeasQuery, type IdeaDetail, type IdeaList } from '@tatva/contracts';
import type { ActorRequest } from '../../common/access/access.guard';
import { Access } from '../../common/access/access.decorator';
import { ApiError } from '../../common/errors/api-error';
import { clientIp } from '../../common/http/client-ip';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ENV, type Env } from '../../config/env';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { IdeasService } from './ideas.service';

/** Guests and every signed-in role read Ideas (Canvas rule 1; prompt 05 section 8.4). */
const OPTIONAL = { realm: 'app', auth: 'optional' } as const;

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

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('IDEA_NOT_FOUND') });

/** MB-4 Ideas (Batch A18 feed and detail). Search and related are MB-5 and not registered here. */
@Controller('ideas')
export class IdeasController {
  private readonly forwardSecret: Buffer | null;

  constructor(
    private readonly ideas: IdeasService,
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
    return this.ideas.list(req.actor, query);
  }

  @Get(':id')
  @Access(OPTIONAL)
  @RateLimit(L_IDEAS_DETAIL)
  detail(@Param('id', uuid) id: string, @Req() req: ActorRequest): Promise<IdeaDetail> {
    return this.ideas.detail(req.actor, id);
  }

  private async guestBucket(req: ActorRequest): Promise<void> {
    const limits = (await this.settings.get(
      SETTING.rateLimits.key,
      SETTING.rateLimits.schema,
    )) as Record<string, unknown>;
    const value = limits.ideas_guest_per_ip_min;
    const limit = typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 60;
    const result = await this.limiter.consume(
      { id: 'L-IDEAS-G', limit, windowS: 60 },
      `ip:${clientIp(req, this.forwardSecret)}`,
    );
    if (!result.allowed) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: result.retryAfterS }, undefined, {
        'Retry-After': String(result.retryAfterS),
      });
    }
  }
}
