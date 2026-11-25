import { SetMetadata } from '@nestjs/common';

export interface RateLimitPolicy {
  id: string;
  limit: number;
  windowS: number;
  key: 'ip' | 'user';
  /**
   * A key of `settings.limits.rate` that overrides `limit` (08 §1.13 values live in settings,
   * DISCOVERY-018 rule 1); `limit` is the fallback when the key is missing.
   */
  limitSetting?: string;
  /**
   * G-11 (TD-10): spend routes fail closed. When the store is unreachable the request answers 503
   * `SERVICE_UNAVAILABLE` instead of being let through (the default fails open, 08 §1.13).
   */
  strict?: boolean;
}

export const RATE_LIMIT_KEY = 'tatva:rate-limit';
export const SKIP_RATE_LIMIT_KEY = 'tatva:skip-rate-limit';

/** A route-specific bucket (a row of 08 §1.13). Routes without one get L-29 or L-30. */
export const RateLimit = (policy: RateLimitPolicy) => SetMetadata(RATE_LIMIT_KEY, policy);

/** Health probes only: the load balancer polls them from one address. */
export const SkipRateLimit = () => SetMetadata(SKIP_RATE_LIMIT_KEY, true);
