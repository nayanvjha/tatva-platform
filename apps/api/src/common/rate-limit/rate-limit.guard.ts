import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { SettingsService } from '../../modules/settings/settings.service';
import { SETTING } from '../../modules/settings/keys';
import { ApiError } from '../errors/api-error';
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
  ) {}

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
    const policy = explicit ?? (await this.defaultPolicy(targets));
    // P1: no route resolves a user yet, so user-keyed buckets fall back to the IP.
    const subject =
      policy.key === 'user' && req.userId ? `u:${req.userId}` : `ip:${req.ip ?? 'unknown'}`;
    const result = await this.limiter.consume(policy, subject);
    if (!result.allowed) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: result.retryAfterS }, undefined, {
        'Retry-After': String(result.retryAfterS),
      });
    }
    return true;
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
