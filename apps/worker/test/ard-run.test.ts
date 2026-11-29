import { AiRegistry, FakeAdapter, resetFakeFailures } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONCURRENCY_RETRY_MS, runAiJob, type RunDeps } from '../src/ai/run';
import { storeAiOutput } from '../src/media/ai-output';
import { tagGeometry } from '../src/media/ai-tag';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 03A J-30 changes (D-ARD-05, D-ARD-07, debts 3, 8, 9, 10) on the fake adapter with an in-memory
 * object store (local SeaweedFS writes hang; see the phase report). These are the additions the prompt
 * lists for mb8-ai.test.ts, kept in their own file so they run without the S3 stand-in.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let other: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const registry = new AiRegistry([new FakeAdapter()]);
const deps = (extra: Partial<RunDeps> = {}): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry,
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
  ...extra,
});

async function runRow(id: string) {
  const [r] = await temp.sql<
    {
      status: string;
      error_code: string | null;
      attempt: number;
      progress: Record<string, unknown>;
    }[]
  >`SELECT status::text, error_code, attempt, progress FROM ai_runs WHERE id = ${id}`;
  return r!;
}

async function usageCount(user: string, cap: string): Promise<number> {
  const [u] = await temp.sql<{ n: number }[]>`
    SELECT coalesce(sum(count), 0)::int AS n FROM ai_usage WHERE user_id = ${user} AND capability = ${cap}::ai_capability`;
  return Number(u!.n);
}

/** A 320 x 240 gradient PNG, so "equal pixels" means something. */
async function gradientPng(): Promise<Buffer> {
  const w = 320;
  const h = 240;
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      raw[i] = (x * 255) / w;
      raw[i + 1] = (y * 255) / h;
      raw[i + 2] = 128;
    }
  }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
}

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800006001');
  other = await newUser(temp.sql, '+919800006002');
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
    room_analysis: { primary: 'fake', model_id: 'fake-vision-1', region: 'local' },
    room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    design_brief: { primary: 'fake', model_id: 'fake-text-1', region: 'local' },
  });
  await setting(temp.sql, 'ai.providers', { fake: { enabled: true } });
  await setting(temp.sql, 'ai.concurrency', {
    room_redesign: 2,
    room_analysis: 4,
    design_brief: 4,
  });
  await temp.sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('J-30 pre-try failures (D-ARD-05)', () => {
  it('a storage error while signing inputs ends failed INPUT_UNAVAILABLE in the same job', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    storage.failSign = true;
    const out = await runAiJob(deps(), id);
    expect(out).toMatchObject({ status: 'failed', error_code: 'INPUT_UNAVAILABLE' });
    expect((await runRow(id)).status).toBe('failed');
  });

  it('a missing input file ends failed INPUT_UNAVAILABLE, never left running', async () => {
    const photo = await newFile(temp.sql, owner, 'ai_input', { deleted: true });
    const id = await newRun(temp.sql, owner, 'room_redesign', { inputs: [photo] });
    expect(await runAiJob(deps(), id)).toMatchObject({
      status: 'failed',
      error_code: 'INPUT_UNAVAILABLE',
    });
    expect((await runRow(id)).status).toBe('failed');
    const [e] = await temp.sql<{ outcome: string }[]>`
      SELECT outcome FROM ai_run_events WHERE run_id = ${id} AND step = 'resolve_inputs'`;
    expect(e!.outcome).toBe('INPUT_UNAVAILABLE');
  });

  it('a stalled BullMQ re-run counts the use once and records restarted', async () => {
    const before = await usageCount(owner, 'design_brief');
    const id = await newRun(temp.sql, owner, 'design_brief', {
      status: 'running',
      startedAt: new Date(Date.now() - 60_000),
      params: { user_text: 'A calm living room' },
    });
    const out = await runAiJob(deps(), id);
    expect(out.status).toBe('done');
    expect(await usageCount(owner, 'design_brief')).toBe(before);
    expect((await runRow(id)).progress).toMatchObject({ restarted: true });
    const fresh = await newRun(temp.sql, owner, 'design_brief', {
      params: { user_text: 'A bright kitchen' },
    });
    await runAiJob(deps(), fresh);
    expect(await usageCount(owner, 'design_brief')).toBe(before + 1);
    expect((await runRow(fresh)).progress.restarted).toBeUndefined();
  });
});

describe('re-signing per provider attempt (debt 9)', () => {
  it('calls signedRead once per provider attempt, never logging a URL', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1, test: { fail: '429', fail_times: 2 } },
    });
    const out = await runAiJob(deps(), id);
    expect(out.status).toBe('done');
    const attempts = (await runRow(id)).attempt;
    expect(attempts).toBe(3);
    expect(storage.signed).toHaveLength(attempts);
    const logged = JSON.stringify([...log.info.mock.calls, ...log.warn.mock.calls]);
    expect(logged).not.toContain('storage.test');
    const events = await temp.sql<{ step: string; outcome: string }[]>`
      SELECT step, outcome FROM ai_run_events WHERE run_id = ${id} ORDER BY started_at, created_at`;
    expect(events.map((e) => e.step)).toEqual([
      'resolve_inputs',
      'provider_concept_1',
      'provider_concept_1',
      'provider_concept_1',
      'store_concept_1',
    ]);
    expect(events.map((e) => e.outcome)).toEqual([
      'ok',
      'rate_limited',
      'rate_limited',
      'ok',
      'ok',
    ]);
  });
});

describe('per-capability concurrency (debt 10)', () => {
  it('with ai.concurrency.room_redesign = 1 and one running, the next job is delayed and its run stays queued', async () => {
    await setting(temp.sql, 'ai.concurrency', { room_redesign: 1 });
    await newRun(temp.sql, other, 'room_redesign', { status: 'running', startedAt: new Date() });
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    const before = await usageCount(owner, 'room_redesign');
    const delay = vi.fn((ms: number) => Promise.reject(new Error(`delayed ${ms}`)));
    await expect(runAiJob(deps({ delay }), id)).rejects.toThrow(`delayed ${CONCURRENCY_RETRY_MS}`);
    expect(delay).toHaveBeenCalledTimes(1);
    expect((await runRow(id)).status).toBe('queued');
    expect(await usageCount(owner, 'room_redesign')).toBe(before);
    // Without the hook the job reports `delayed`; with room again it runs.
    expect(await runAiJob(deps(), id)).toEqual({ status: 'delayed' });
    await setting(temp.sql, 'ai.concurrency', { room_redesign: 2 });
    expect((await runAiJob(deps(), id)).status).toBe('done');
  });
});

describe('untagged master (D-ARD-07)', () => {
  it('every image output of a run has master_file_id set to an ai_master file', async () => {
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 2 },
    });
    expect((await runAiJob(deps(), id)).status).toBe('done');
    const outs = await temp.sql<
      { master_file_id: string | null; purpose: string | null; visibility: string }[]
    >`
      SELECT o.master_file_id, m.purpose::text AS purpose, m.visibility::text AS visibility
        FROM ai_run_outputs o LEFT JOIN files m ON m.id = o.master_file_id WHERE o.run_id = ${id}`;
    expect(outs).toHaveLength(2);
    for (const o of outs) {
      expect(o.master_file_id).toBeTruthy();
      expect(o).toMatchObject({ purpose: 'ai_master', visibility: 'private' });
    }
  });

  it('stores master bytes equal to the provider pixels; the display differs in the tag corner', async () => {
    const runId = await newRun(temp.sql, owner, 'room_redesign', { status: 'running' });
    const source = await newFile(temp.sql, owner);
    const png = await gradientPng();
    const stored = await storeAiOutput(
      { sql: temp.sql, storage: storage.asStorage() },
      {
        runId,
        ownerUserId: owner,
        variantIndex: 0,
        concept: { bytes: png, mime: 'image/png', width: 320, height: 240 },
        sourceFileId: source,
        provider: 'fake',
        model: 'fake-image-1',
      },
    );
    const [m] = await temp.sql<{ storage_key: string; purpose: string; mime: string }[]>`
      SELECT storage_key, purpose::text, mime FROM files WHERE id = ${stored.masterFileId}`;
    expect(m).toMatchObject({ purpose: 'ai_master', mime: 'image/png' });
    expect(m!.storage_key).toBe(`files/${stored.masterFileId}/original.png`);
    const masterBytes = storage.objects.get(m!.storage_key)!;
    const masterRaw = await sharp(masterBytes).removeAlpha().raw().toBuffer();
    const providerRaw = await sharp(png).removeAlpha().raw().toBuffer();
    expect(masterRaw.equals(providerRaw)).toBe(true);

    const [d] = await temp.sql<{ variants: Record<string, string> }[]>`
      SELECT variants FROM files WHERE id = ${stored.fileId}`;
    const display = storage.objects.get(d!.variants.display!)!;
    const meta = await sharp(display).metadata();
    const displayRaw = await sharp(display)
      .resize(320, 240, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();
    const g = tagGeometry(320, 240);
    const box = {
      x0: g.left,
      y0: g.top,
      x1: Math.min(320, g.left + g.width),
      y1: Math.min(240, g.top + g.height),
    };
    let inside = 0;
    let insideN = 0;
    let outside = 0;
    let outsideN = 0;
    for (let y = 0; y < 240; y++) {
      for (let x = 0; x < 320; x++) {
        const i = (y * 320 + x) * 3;
        const diff =
          Math.abs(displayRaw[i]! - masterRaw[i]!) +
          Math.abs(displayRaw[i + 1]! - masterRaw[i + 1]!) +
          Math.abs(displayRaw[i + 2]! - masterRaw[i + 2]!);
        if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) {
          inside += diff;
          insideN += 1;
        } else {
          outside += diff;
          outsideN += 1;
        }
      }
    }
    expect(meta.width).toBeGreaterThan(0);
    expect(insideN).toBeGreaterThan(0);
    expect(inside / insideN).toBeGreaterThan(outside / outsideN + 10);
  });

  it('removes every object it wrote when the database write fails', async () => {
    const source = await newFile(temp.sql, owner);
    const png = await gradientPng();
    await expect(
      storeAiOutput(
        { sql: temp.sql, storage: storage.asStorage() },
        {
          runId: '00000000-0000-4000-8000-000000000000',
          ownerUserId: owner,
          variantIndex: 0,
          concept: { bytes: png, mime: 'image/png', width: 320, height: 240 },
          sourceFileId: source,
          provider: 'fake',
          model: 'fake-image-1',
        },
      ),
    ).rejects.toThrow();
    expect(storage.objects.size).toBe(0);
    expect(storage.removed.length).toBeGreaterThanOrEqual(4);
  });

  it('a re-edit of an output signs its master, not the tagged display', async () => {
    const photo = await newFile(temp.sql, owner);
    const first = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    await runAiJob(deps(), first);
    const [o] = await temp.sql<{ file_id: string; master_key: string }[]>`
      SELECT o.file_id, m.storage_key AS master_key FROM ai_run_outputs o JOIN files m ON m.id = o.master_file_id
       WHERE o.run_id = ${first}`;
    storage.signed.length = 0;
    const edit = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [o!.file_id],
      params: { concepts: 1 },
    });
    expect((await runAiJob(deps(), edit)).status).toBe('done');
    expect(storage.signed).toEqual([o!.master_key]);
  });
});
