import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { errorClassOf, isFinalAttempt, objectRef, onFinalFailure } from '../src/failures';
import { beat, HEARTBEAT_KEY, healthReport } from '../src/health';

/** G-26: final failures are recorded (ids only, once per open job) and the worker reports its health. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});
const log = { error: vi.fn(), warn: vi.fn() };
const job = (
  o: Partial<{
    id: string;
    name: string;
    data: unknown;
    attemptsMade: number;
    attempts: number;
  }> = {},
) => ({
  id: o.id ?? 'j30-0000',
  name: o.name ?? 'j30-ai-run',
  data: o.data ?? {
    runId: '7f1c0d1e-0000-4000-8000-000000000001',
    url: 'https://secret.example/x?sig=abc',
    note: 'member text',
  },
  attemptsMade: o.attemptsMade ?? 1,
  opts: { attempts: o.attempts ?? 1 },
});

describe('onFinalFailure (TD-13, TD-14)', () => {
  it('writes one row after the last attempt with ids only, the class and code, and tells Sentry', async () => {
    const capture = vi.fn();
    const err = Object.assign(new TypeError('boom with https://secret.example/x'), {
      code: 'ECONNRESET',
    });
    expect(await onFinalFailure({ sql: temp.sql, log, capture }, 'ai', job(), err)).toBe(true);
    const rows = await temp.sql<
      {
        queue: string;
        error_class: string;
        error_code: string;
        object_ref: unknown;
        status: string;
      }[]
    >`
      SELECT queue, error_class, error_code, object_ref, status FROM job_failures`;
    expect(rows).toEqual([
      {
        queue: 'ai',
        error_class: 'TypeError',
        error_code: 'ECONNRESET',
        object_ref: { runId: '7f1c0d1e-0000-4000-8000-000000000001' },
        status: 'open',
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain('secret');
    expect(capture).toHaveBeenCalledWith(err, {
      queue: 'ai',
      job: 'j30-ai-run',
      error_class: 'TypeError',
    });
    // The same job failing again while its row is open writes nothing new.
    await onFinalFailure({ sql: temp.sql, log }, 'ai', job(), err);
    expect((await temp.sql`SELECT 1 FROM job_failures`).length).toBe(1);
  });

  it('only logs an attempt that will be retried', async () => {
    const capture = vi.fn();
    expect(
      await onFinalFailure(
        { sql: temp.sql, log, capture },
        'media',
        job({ id: 'm1', attemptsMade: 1, attempts: 3 }),
        new Error('x'),
      ),
    ).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    expect(isFinalAttempt({ attemptsMade: 3, opts: { attempts: 3 } })).toBe(true);
  });

  it('keeps ids only and a safe class name', () => {
    expect(
      objectRef({ export_id: 'abc-1', fileId: 'f-2', url: 'https://x', text: 'hello', id: 'x/y' }),
    ).toEqual({ export_id: 'abc-1', fileId: 'f-2' });
    expect(errorClassOf({ name: 'Bad name with spaces', code: 'lowercase' })).toEqual({
      cls: 'Error',
      code: null,
    });
  });
});

describe('worker health (TD-12)', () => {
  it('writes a heartbeat and reports both stores', async () => {
    const store = new Map<string, string>();
    const redis = {
      set: vi.fn((k: string, v: string) => (store.set(k, v), Promise.resolve('OK'))),
      get: vi.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
      ping: vi.fn(() => Promise.resolve('PONG')),
    };
    await beat({ redis: redis as never, sql: temp.sql, now: () => Date.UTC(2026, 10, 26) }, 30_000);
    expect(redis.set).toHaveBeenCalledWith(
      HEARTBEAT_KEY,
      String(Date.UTC(2026, 10, 26)),
      'PX',
      90_000,
    );
    const r = await healthReport({ redis: redis as never, sql: temp.sql });
    expect(r).toEqual({
      ok: true,
      body: {
        status: 'ready',
        checks: { valkey: true, database: true },
        last_heartbeat: '2026-11-26T00:00:00.000Z',
      },
    });
    const down = await healthReport({
      redis: { ...redis, ping: () => Promise.reject(new Error('down')) } as never,
      sql: temp.sql,
    });
    expect(down.ok).toBe(false);
    expect(down.body).toMatchObject({
      status: 'degraded',
      checks: { valkey: false, database: true },
    });
  });
});
