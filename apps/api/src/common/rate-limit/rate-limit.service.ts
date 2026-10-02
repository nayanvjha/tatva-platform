import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { VALKEY } from '../../infra/infra.module';

/**
 * Token bucket in Valkey (08 §1.13): shared by every API instance, keyed per IP, user,
 * HMAC(phone) or object. The script reads the server clock so instances never disagree.
 * Returns [allowed (0|1), retry_after_ms].
 */
const TOKEN_BUCKET = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_ms = tonumber(ARGV[2])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local state = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts = tonumber(state[2])
if tokens == nil then tokens = capacity; ts = now end
tokens = math.min(capacity, tokens + math.max(0, now - ts) * refill_per_ms)
local allowed = 0
local retry = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  retry = math.ceil((1 - tokens) / refill_per_ms)
end
redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', now)
redis.call('PEXPIRE', key, math.ceil(capacity / refill_per_ms) + 1000)
return { allowed, retry }
`;

export interface Bucket {
  /** Row id from 08 §1.13, e.g. "L-30"; part of the key so limits never share buckets. */
  id: string;
  limit: number;
  windowS: number;
}

export type ConsumeResult = { allowed: true } | { allowed: false; retryAfterS: number };

@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);

  constructor(@Inject(VALKEY) private readonly valkey: Redis) {}

  /**
   * Consumes one token. When Valkey is unreachable this fails open and logs an error
   * (08 §1.13); callers that must fail closed (OTP, P3) use `consumeStrict`.
   */
  async consume(bucket: Bucket, subject: string): Promise<ConsumeResult> {
    try {
      return await this.consumeStrict(bucket, subject);
    } catch (err) {
      this.logger.error(
        { bucket: bucket.id, err: err instanceof Error ? err.message : 'unknown' },
        'rate limit store unavailable; failing open',
      );
      return { allowed: true };
    }
  }

  /**
   * Fixed-window counter: increments and returns the count within `windowS`. Throws when Valkey is
   * unreachable (callers on OTP paths turn that into 503, failing closed).
   */
  async increment(key: string, windowS: number, by = 1): Promise<number> {
    const results = await this.valkey
      .multi()
      .incrby(`cnt:${key}`, by)
      .expire(`cnt:${key}`, windowS, 'NX')
      .exec();
    const count = results?.[0]?.[1];
    if (typeof count !== 'number') throw new Error('counter unavailable');
    return count;
  }

  async count(key: string): Promise<number> {
    return Number((await this.valkey.get(`cnt:${key}`)) ?? 0);
  }

  async reset(key: string): Promise<void> {
    await this.valkey.del(`cnt:${key}`);
  }

  async consumeStrict(bucket: Bucket, subject: string): Promise<ConsumeResult> {
    const refillPerMs = bucket.limit / (bucket.windowS * 1000);
    const [allowed, retryMs] = (await this.valkey.eval(
      TOKEN_BUCKET,
      1,
      `rl:${bucket.id}:${subject}`,
      bucket.limit,
      refillPerMs,
    )) as [number, number];
    if (allowed === 1) return { allowed: true };
    return { allowed: false, retryAfterS: Math.max(1, Math.ceil(retryMs / 1000)) };
  }
}
