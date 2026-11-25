import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { SettingsService } from '../../modules/settings/settings.service';
import { SETTING } from '../../modules/settings/keys';
import { ENV, type Env } from '../../config/env';
import { ApiError } from '../errors/api-error';
import { clientIp } from '../http/client-ip';
import { ACCESS_KEY, type AccessPolicy } from '../access/access.decorator';
import { RATE_LIMIT_KEY, SKIP_RATE_LIMIT_KEY, type RateLimitPolicy } from './rate-limit.decorator';
import { RateLimitService } from './rate-limit.service';

/**
 * Applies the route's bucket, or the defaults from `settings.limits.rate`:
 * L-30 public, 120 per minute per IP; L-29 authenticated, 300 per minute per user.
 * Excess answers 429 RATE_LIMITED with Retry-After.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimitService,
    private readonly settings: SettingsService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.forwardSecret = env.WEB_FORWARD_SECRET
      ? Buffer.from(env.WEB_FORWARD_SECRET, 'base64')
      : null;
  }

  private readonly forwardSecret: Buffer | null;

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets: [
      ReturnType<ExecutionContext['getHandler']>,
      ReturnType<ExecutionContext['getClass']>,
    ] = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(SKIP_RATE_LIMIT_KEY, targets)) return true;

    const req = context.switchToHttp().getRequest<Request & { userId?: string }>();
    const explicit = this.reflector.getAllAndOverride<RateLimitPolicy | undefined>(
      RATE_LIMIT_KEY,
      targets,
    );
    const policy = explicit ? await this.withSetting(explicit) : await this.defaultPolicy(targets);
    // A user-keyed bucket on a guest request falls back to the IP. The IP is the visitor's even
    // when the web app renders the page on the server (signed forward, D-P8-24).
    const subject =
      policy.key === 'user' && req.userId
        ? `u:${req.userId}`
        : `ip:${clientIp(req, this.forwardSecret)}`;
    let result;
    if (policy.strict) {
      try {
        result = await this.limiter.consumeStrict(policy, subject);
      } catch {
        throw new ApiError('SERVICE_UNAVAILABLE');
      }
    } else {
      result = await this.limiter.consume(policy, subject);
    }
    if (!result.allowed) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: result.retryAfterS }, undefined, {
        'Retry-After': String(result.retryAfterS),
      });
    }
    return true;
  }

  /** A route bucket whose value lives in `settings.limits.rate` (D-P8-16). */
  private async withSetting(policy: RateLimitPolicy): Promise<RateLimitPolicy> {
    if (!policy.limitSetting) return policy;
    const limits = (await this.settings.get(
      SETTING.rateLimits.key,
      SETTING.rateLimits.schema,
    )) as Record<string, unknown>;
    const value = limits[policy.limitSetting];
    return typeof value === 'number' && Number.isInteger(value) && value > 0
      ? { ...policy, limit: value }
      : policy;
  }

  private async defaultPolicy(
    targets: [ReturnType<ExecutionContext['getHandler']>, ReturnType<ExecutionContext['getClass']>],
  ): Promise<RateLimitPolicy> {
    const access = this.reflector.getAllAndOverride<AccessPolicy | undefined>(ACCESS_KEY, targets);
    const limits = await this.settings.get(SETTING.rateLimits.key, SETTING.rateLimits.schema);
    if (access?.auth === 'session' || access?.auth === 'staff') {
      return { id: 'L-29', limit: limits.authenticated_default_per_min, windowS: 60, key: 'user' };
    }
    return { id: 'L-30', limit: limits.public_default_per_ip_min, windowS: 60, key: 'ip' };
  }
}
