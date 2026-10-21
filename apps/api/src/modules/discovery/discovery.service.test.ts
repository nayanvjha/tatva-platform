import { describe, expect, it } from 'vitest';
import { ApiError } from '../../common/errors/api-error';
import type { Env } from '../../config/env';
import { DiscoveryService } from './discovery.service';

describe('DiscoveryService without a cursor key (D-P8-54)', () => {
  it('answers 503 before touching the database, as the verification routes do', async () => {
    const service = new DiscoveryService(
      {} as never,
      {} as never,
      { DISCOVERY_CURSOR_KEY: undefined } as unknown as Env,
      {} as never,
      {} as never,
    );
    const err = await service.list(undefined, {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('SERVICE_UNAVAILABLE');
  });
});

describe('DiscoveryService statement timeout (D-P8-13)', () => {
  it('maps a cancelled statement to 503 with Retry-After', async () => {
    const settings = {
      get: (key: string) =>
        Promise.resolve(
          key === 'discovery.search'
            ? { similarity_threshold: 0.3, word_similarity_threshold: 0.6 }
            : key === 'discovery.timeouts'
              ? { statement_ms: 2000 }
              : { min_public_per_category: 1 },
        ),
    };
    const db = {
      sql: {
        begin: () => Promise.reject(Object.assign(new Error('canceling'), { code: '57014' })),
      },
    };
    const service = new DiscoveryService(
      db as never,
      {} as never,
      { DISCOVERY_CURSOR_KEY: Buffer.alloc(32, 1).toString('base64') } as unknown as Env,
      settings as never,
      {} as never,
    );
    const err = (await service.list(undefined, {}).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('SERVICE_UNAVAILABLE');
    expect(err.headers['Retry-After']).toBe('5');
  });
});
