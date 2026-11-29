import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runJobFailuresPurge } from '../src/jobs/job-failures-purge';

/** G-26 gap: handled dead-letter rows go after the retention days; open rows never do. */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let staffId: string;

async function failure(status: 'open' | 'retried' | 'discarded', daysAgo: number): Promise<string> {
  const handled = status === 'open' ? null : staffId;
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO job_failures (queue, job_name, job_id, attempts, error_class, status, handled_by_staff_id, created_at, handled_at)
    VALUES ('media', 'thumbs', ${`j-${Math.random()}`}, 3, 'Error', ${status}, ${handled},
            now() - make_interval(days => ${daysAgo}),
            ${status === 'open' ? null : temp.sql`now() - make_interval(days => ${daysAgo})`})
    RETURNING id`;
  return r!.id;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  const [s] = await temp.sql<
    { id: string }[]
  >`INSERT INTO staff (email, name, role) VALUES ('p@example.test', 'P', 'ops') RETURNING id`;
  staffId = s!.id;
});
afterAll(async () => temp?.drop());

describe('job failures purge', () => {
  it('deletes handled rows past the retention days and keeps open and recent rows', async () => {
    const oldRetried = await failure('retried', 40);
    const oldDiscarded = await failure('discarded', 31);
    const recentRetried = await failure('retried', 5);
    const oldOpen = await failure('open', 400);
    const result = await runJobFailuresPurge(temp.sql);
    expect(result.days).toBe(30);
    const left = (await temp.sql<{ id: string }[]>`SELECT id FROM job_failures`).map((r) => r.id);
    expect(left).toContain(recentRetried);
    expect(left).toContain(oldOpen);
    expect(left).not.toContain(oldRetried);
    expect(left).not.toContain(oldDiscarded);
  });

  it('keeps everything when the setting is missing or broken', async () => {
    const old = await failure('discarded', 90);
    await temp.sql`UPDATE settings SET value = '{"retention_days":"soon"}' WHERE key = 'ops.job_failures'`;
    expect(await runJobFailuresPurge(temp.sql)).toEqual({ deleted: 0, days: 0 });
    const [row] = await temp.sql`SELECT id FROM job_failures WHERE id = ${old}`;
    expect(row).toBeDefined();
    await temp.sql`UPDATE settings SET value = '{"retention_days":30}' WHERE key = 'ops.job_failures'`;
  });
});
