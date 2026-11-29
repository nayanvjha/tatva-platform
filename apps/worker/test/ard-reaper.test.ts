import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runAiReaper, type ReaperJob, type ReaperQueue } from '../src/ai/reaper';
import { usagePeriodStart } from '../src/ai/settings';
import { newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 03A J-42 (D-ARD-05): stale runs end `failed STALE_RUN`, the use is returned once, a fresh
 * active job is left alone, and a partial run keeps its stored outputs.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;

class FakeQueue implements ReaperQueue {
  readonly jobs = new Map<string, { state: string; removed: boolean }>();
  add(jobId: string, state: string) {
    this.jobs.set(jobId, { state, removed: false });
  }
  getJob(jobId: string): Promise<ReaperJob | undefined> {
    const j = this.jobs.get(jobId);
    if (!j || j.removed) return Promise.resolve(undefined);
    return Promise.resolve({
      getState: () => Promise.resolve(j.state),
      remove: () => {
        j.removed = true;
        return Promise.resolve();
      },
    });
  }
}

async function usage(user: string, cap: string): Promise<number> {
  const [u] = await temp.sql<{ count: number }[]>`
    SELECT coalesce(sum(count), 0)::int AS count FROM ai_usage WHERE user_id = ${user} AND capability = ${cap}::ai_capability`;
  return Number(u!.count);
}

async function run(id: string) {
  const [r] = await temp.sql<
    {
      status: string;
      error_code: string | null;
      finished: boolean;
      output: Record<string, unknown> | null;
    }[]
  >`SELECT status::text, error_code, finished_at IS NOT NULL AS finished, output FROM ai_runs WHERE id = ${id}`;
  return r!;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  await setting(temp.sql, 'ai.reaper', { stale_minutes: 15 });
  await setting(temp.sql, 'ai.limits', {
    room_redesign: { count: 10, period_days: 7, warn_at: 2 },
    room_analysis: { count: 10, period_days: 7, warn_at: 2 },
  });
});
afterAll(async () => {
  await temp?.drop();
});

describe('J-42 stuck-run reaper (D-ARD-05)', () => {
  it('ends a stale running run as failed STALE_RUN and returns the use exactly once over two passes', async () => {
    const user = await newUser(temp.sql, '+919800005001');
    const startedAt = new Date(Date.now() - 40 * 60_000);
    const id = await newRun(temp.sql, user, 'room_redesign', {
      status: 'running',
      startedAt,
      updatedMinutesAgo: 30,
    });
    await temp.sql`
      INSERT INTO ai_usage (user_id, capability, period_start, count)
      VALUES (${user}, 'room_redesign', ${usagePeriodStart(startedAt, 7)}::date, 2)`;
    const queue = new FakeQueue();
    queue.add(`j30-${id}`, 'active');
    const log = { info: vi.fn() };
    // The job is "active" but its lock is gone (its worker died).
    const first = await runAiReaper(temp.sql, queue, {
      lockFresh: () => Promise.resolve(false),
      log,
    });
    expect(first.reaped).toBe(1);
    expect(first.usageReturned).toBe(1);
    expect(await run(id)).toMatchObject({
      status: 'failed',
      error_code: 'STALE_RUN',
      finished: true,
    });
    expect((await run(id)).output).toMatchObject({ usage_returned: true });
    expect(await usage(user, 'room_redesign')).toBe(1);
    const second = await runAiReaper(temp.sql, queue, {
      lockFresh: () => Promise.resolve(false),
      log,
    });
    expect(second.reaped).toBe(0);
    expect(await usage(user, 'room_redesign')).toBe(1);
    // One redacted line per reaped run: ids and codes only.
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info.mock.calls[0]![0]).toMatchObject({ run_id: id, error_code: 'STALE_RUN' });
    expect(JSON.stringify(log.info.mock.calls[0]![0])).not.toMatch(/https?:/);
  });

  it('skips an active job with a fresh lock and a recently queued waiting job', async () => {
    const user = await newUser(temp.sql, '+919800005002');
    const active = await newRun(temp.sql, user, 'room_redesign', {
      status: 'running',
      startedAt: new Date(Date.now() - 30 * 60_000),
      updatedMinutesAgo: 20,
    });
    const waiting = await newRun(temp.sql, user, 'room_analysis', { updatedMinutesAgo: 20 });
    const queue = new FakeQueue();
    queue.add(`j30-${active}`, 'active');
    queue.add(`j30-${waiting}`, 'waiting');
    const r = await runAiReaper(temp.sql, queue, { lockFresh: () => Promise.resolve(true) });
    expect(r.skipped).toBe(2);
    expect((await run(active)).status).toBe('running');
    expect((await run(waiting)).status).toBe('queued');
  });

  it('ends a queued run whose job is gone, without returning a use it never counted', async () => {
    const user = await newUser(temp.sql, '+919800005003');
    const id = await newRun(temp.sql, user, 'room_analysis', { updatedMinutesAgo: 20 });
    // Earlier tests' runs have no job in this fresh queue, so they may be reaped here too.
    const r = await runAiReaper(temp.sql, new FakeQueue());
    expect(r.reaped).toBeGreaterThanOrEqual(1);
    expect(await run(id)).toMatchObject({ status: 'failed', error_code: 'STALE_RUN' });
    expect(await usage(user, 'room_analysis')).toBe(0);
  });

  it('ends a waiting queued run only after three stale windows, and removes the leftover job', async () => {
    const user = await newUser(temp.sql, '+919800005004');
    const id = await newRun(temp.sql, user, 'room_analysis', { updatedMinutesAgo: 50 });
    const queue = new FakeQueue();
    queue.add(`j30-${id}`, 'delayed');
    const r = await runAiReaper(temp.sql, queue);
    expect(r.reaped).toBeGreaterThanOrEqual(1);
    expect(await run(id)).toMatchObject({ status: 'failed', error_code: 'STALE_RUN' });
    expect(queue.jobs.get(`j30-${id}`)!.removed).toBe(true);
  });

  it('a partial run ends failed STALE_RUN with its stored outputs intact', async () => {
    const user = await newUser(temp.sql, '+919800005005');
    const id = await newRun(temp.sql, user, 'room_redesign', {
      status: 'partial',
      startedAt: new Date(Date.now() - 60 * 60_000),
      updatedMinutesAgo: 30,
    });
    const out = await newFile(temp.sql, user, 'ai_output');
    await temp.sql`INSERT INTO ai_run_outputs (run_id, variant_index, file_id) VALUES (${id}, 0, ${out})`;
    await runAiReaper(temp.sql, new FakeQueue());
    expect(await run(id)).toMatchObject({ status: 'failed', error_code: 'STALE_RUN' });
    const [o] = await temp.sql<
      { file_id: string }[]
    >`SELECT file_id FROM ai_run_outputs WHERE run_id = ${id}`;
    expect(o!.file_id).toBe(out);
    const [f] = await temp.sql<
      { d: boolean }[]
    >`SELECT deleted_at IS NOT NULL AS d FROM files WHERE id = ${out}`;
    expect(f!.d).toBe(false);
  });
});
