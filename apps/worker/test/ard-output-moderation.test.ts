import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob, type RunDeps } from '../src/ai/run';
import {
  returnUseWhenAllHeld,
  runAiOutputModerationBackfill,
} from '../src/media/ai-output-moderation';
import {
  DevApproveModerator,
  StaffReviewModerator,
  type ImageModerator,
  type ModerationResult,
} from '../src/media/moderation';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 13 (D-ARD-20, debt 15): every image J-30 stores is moderated with the J-12 moderator right
 * after it is stored. Fake adapter, in-memory object store (local SeaweedFS hangs).
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const registry = new AiRegistry([new FakeAdapter()]);
const flagAll: ImageModerator = {
  check: (): Promise<ModerationResult> => Promise.resolve({ flagged: true, categories: ['Test'] }),
};
const broken: ImageModerator = { check: () => Promise.reject(new Error('rekognition down')) };
const deps = (moderator?: ImageModerator, requestId?: string): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry,
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
  ...(moderator ? { moderator } : {}),
  ...(requestId ? { requestId } : {}),
});

async function outputs(runId: string) {
  return temp.sql<{ status: string }[]>`
    SELECT f.moderation_status::text AS status FROM ai_run_outputs o JOIN files f ON f.id = o.file_id
     WHERE o.run_id = ${runId} ORDER BY o.variant_index`;
}
async function usage(): Promise<number> {
  const [u] = await temp.sql<{ n: number }[]>`
    SELECT coalesce(sum(count), 0)::int AS n FROM ai_usage
     WHERE user_id = ${owner} AND capability = 'room_redesign'`;
  return Number(u!.n);
}
async function events(runId: string) {
  return temp.sql<{ step: string; outcome: string; detail: unknown }[]>`
    SELECT step, outcome, detail FROM ai_run_events WHERE run_id = ${runId} ORDER BY started_at`;
}
const parse = (v: unknown) =>
  (typeof v === 'string' ? JSON.parse(v) : v) as Record<string, unknown>;
async function newRedesign(concepts = 2) {
  const photo = await newFile(temp.sql, owner);
  return newRun(temp.sql, owner, 'room_redesign', { inputs: [photo], params: { concepts } });
}

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800006131');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  resetFakeFailures();
  log.info.mockClear();
  log.warn.mockClear();
  await setting(temp.sql, 'ai.routes', {
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
  });
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await setting(temp.sql, 'ai.limits', {
    room_redesign: { count: 50, period_days: 7, warn_at: 2 },
  });
  await setting(temp.sql, 'ai.concurrency', { room_redesign: 4 });
  await temp.sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('J-30 output moderation (prompt 13 E table)', () => {
  it('automated, not flagged: every output approved, none stays pending, use kept', async () => {
    const id = await newRedesign(2);
    const before = await usage();
    expect((await runAiJob(deps(new DevApproveModerator()), id)).status).toBe('done');
    expect((await outputs(id)).map((o) => o.status)).toEqual(['approved', 'approved']);
    const [left] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM files f JOIN ai_run_outputs o ON o.file_id = f.id
       WHERE o.run_id = ${id} AND f.moderation_status = 'pending'`;
    expect(left!.n).toBe(0);
    expect(await usage()).toBe(before + 1);
    const steps = (await events(id)).filter((e) => e.step.startsWith('moderating'));
    expect(steps.map((e) => e.outcome)).toEqual(['approved', 'approved']);
  });

  it('automated, flagged: outputs flagged and the use returned exactly once', async () => {
    const id = await newRedesign(2);
    const before = await usage();
    expect((await runAiJob(deps(flagAll), id)).status).toBe('done');
    expect((await outputs(id)).map((o) => o.status)).toEqual(['flagged', 'flagged']);
    expect(await usage()).toBe(before);
    const [run] = await temp.sql<{ progress: unknown; output: unknown }[]>`
      SELECT progress, output FROM ai_runs WHERE id = ${id}`;
    expect(parse(run!.progress).use_returned).toBe(true);
    expect(parse(run!.output).usage_returned).toBe(true);
    // A later staff removal or backfill cannot return it a second time.
    expect(await returnUseWhenAllHeld(temp.sql, id)).toBe(false);
    expect(await usage()).toBe(before);
  });

  it('staff review mode: outputs stay pending (in the queue) and the use is kept', async () => {
    const id = await newRedesign(1);
    const before = await usage();
    await runAiJob(deps(new StaffReviewModerator()), id);
    expect((await outputs(id)).map((o) => o.status)).toEqual(['pending']);
    expect(await usage()).toBe(before + 1);
    expect((await events(id)).find((e) => e.step.startsWith('moderating'))?.outcome).toBe('review');
  });

  it('moderator error: pending, never approved, the run still ends done', async () => {
    const id = await newRedesign(1);
    expect((await runAiJob(deps(broken), id)).status).toBe('done');
    expect((await outputs(id)).map((o) => o.status)).toEqual(['pending']);
    expect((await events(id)).find((e) => e.step.startsWith('moderating'))?.outcome).toBe('error');
    expect(log.warn).toHaveBeenCalled();
  });

  it('staff removing every output of a finished run returns its use once', async () => {
    const id = await newRedesign(1);
    const before = await usage();
    await runAiJob(deps(new StaffReviewModerator()), id);
    expect(await usage()).toBe(before + 1);
    await temp.sql`UPDATE files SET moderation_status = 'removed'
                    WHERE id IN (SELECT file_id FROM ai_run_outputs WHERE run_id = ${id})`;
    expect(await returnUseWhenAllHeld(temp.sql, id)).toBe(true);
    expect(await returnUseWhenAllHeld(temp.sql, id)).toBe(false);
    expect(await usage()).toBe(before);
  });
});

describe('request id (D-ARD-20)', () => {
  it('reaches every event detail and the per-stage log line, never a URL', async () => {
    const id = await newRedesign(1);
    const rid = '11111111-2222-4333-8444-555555555555';
    await runAiJob(deps(new DevApproveModerator(), rid), id);
    const all = await events(id);
    expect(all.length).toBeGreaterThan(2);
    for (const e of all) expect(parse(e.detail).request_id).toBe(rid);
    const stage = log.info.mock.calls.filter((c) => c[1] === 'ai run stage');
    expect(stage.length).toBe(all.length);
    for (const [o] of stage) {
      expect(o).toMatchObject({ run_id: id, request_id: rid, capability: 'room_redesign' });
      expect(JSON.stringify(o)).not.toMatch(/https?:\/\//);
    }
  });

  it('without a request id the detail has none', async () => {
    const id = await newRedesign(1);
    await runAiJob(deps(new DevApproveModerator()), id);
    for (const e of await events(id)) expect(parse(e.detail).request_id).toBeUndefined();
  });
});

describe('backfill (ai-output-moderation-backfill)', () => {
  it('moderates old pending outputs; staff review mode changes nothing', async () => {
    const id = await newRedesign(2);
    await runAiJob(deps(), id); // before ARD 13: no moderator, left pending
    expect((await outputs(id)).map((o) => o.status)).toEqual(['pending', 'pending']);
    const store = storage.asStorage();
    const review = await runAiOutputModerationBackfill({
      sql: temp.sql,
      storage: store,
      moderator: new StaffReviewModerator(),
      log,
    });
    expect(review.review).toBeGreaterThanOrEqual(2);
    expect((await outputs(id)).map((o) => o.status)).toEqual(['pending', 'pending']);
    const done = await runAiOutputModerationBackfill({
      sql: temp.sql,
      storage: store,
      moderator: flagAll,
      log,
    });
    expect(done.flagged).toBeGreaterThanOrEqual(2);
    expect((await outputs(id)).map((o) => o.status)).toEqual(['flagged', 'flagged']);
    expect(done.uses_returned).toBeGreaterThanOrEqual(1);
  });
});
