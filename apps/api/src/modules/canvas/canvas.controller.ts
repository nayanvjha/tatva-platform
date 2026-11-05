import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { CanvasFeedQuery, type CanvasFeedList } from '@tatva/contracts';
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
import { CanvasService } from './canvas.service';

/** Guests and every signed-in role read the feed, as `GET /ideas` (Canvas rule 1). */
const OPTIONAL = { realm: 'app', auth: 'optional' } as const;

/** The Ideas feed's limits (300 per minute per member; guests 60 per IP), in their own buckets. */
const L_CANVAS = {
  id: 'L-CANVAS',
  limit: 300,
  windowS: 60,
  key: 'user',
  limitSetting: 'ideas_member_per_min',
} as const;

/** The one Canvas feed (Track C Part 2, D-TC-09). */
@Controller('canvas')
export class CanvasController {
  private readonly forwardSecret: Buffer | null;

  constructor(
    private readonly canvas: CanvasService,
    private readonly limiter: RateLimitService,
    private readonly settings: SettingsService,
    @Inject(ENV) env: Env,
  ) {
    this.forwardSecret = env.WEB_FORWARD_SECRET
      ? Buffer.from(env.WEB_FORWARD_SECRET, 'base64')
      : null;
  }

  @Get('feed')
  @Access(OPTIONAL)
  @RateLimit(L_CANVAS)
  async feed(
    @Query(new ZodPipe(CanvasFeedQuery)) query: CanvasFeedQuery,
    @Req() req: ActorRequest,
  ): Promise<CanvasFeedList> {
    if (req.actor?.kind !== 'user') await this.guestBucket(req);
    return this.canvas.feed(req.actor, query);
  }

  /** A guest also passes the per-IP bucket (one route has one policy, so it is checked here). */
  private async guestBucket(req: ActorRequest): Promise<void> {
    const limits = (await this.settings.get(
      SETTING.rateLimits.key,
      SETTING.rateLimits.schema,
    )) as Record<string, unknown>;
    const value = limits.ideas_guest_per_ip_min;
    const limit = typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 60;
    const result = await this.limiter.consume(
      { id: 'L-CANVAS-G', limit, windowS: 60 },
      `ip:${clientIp(req, this.forwardSecret)}`,
    );
    if (!result.allowed) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: result.retryAfterS }, undefined, {
        'Retry-After': String(result.retryAfterS),
      });
    }
  }
}
