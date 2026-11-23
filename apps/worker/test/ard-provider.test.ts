import {
  AiRegistry,
  FakeAdapter,
  GeminiAdapter,
  OpenAiImageAdapter,
  resetFakeFailures,
  solidPng,
} from '@tatva/ai';
import type { FetchLike } from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAiJob, type RunDeps } from '../src/ai/run';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 03B J-30 additions (E2, E3, H) with mocked provider HTTP and an in-memory object store (local
 * SeaweedFS writes hang, so mb8-ai.test.ts cannot start locally; see the phase report). No network.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const ROOM = solidPng(64, 48, [200, 180, 160]);
const OUT = solidPng(96, 72, [20, 40, 60]);

/** Answers our signed storage links with the room photo and the provider with `status` and `body`. */
function provider(status: number, body: unknown, calls: string[]): FetchLike {
  return (url) => {
    calls.push(url);
    if (url.startsWith('https://storage.test/'))
      return Promise.resolve(new Response(Buffer.from(ROOM)));
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
}

const geminiImage = {
  candidates: [
    {
      content: {
        parts: [
          { inlineData: { mimeType: 'image/png', data: Buffer.from(OUT).toString('base64') } },
        ],
      },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 1290 },
};

const deps = (registry: AiRegistry): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry,
  log,
  sleep: () => Promise.resolve(),
  allowTestHooks: true,
});

async function runRow(id: string) {
  const [r] = await temp.sql<
    {
      status: string;
      error_code: string | null;
      attempt: number;
      output: Record<string, unknown> | null;
      model_id: string;
    }[]
  >`SELECT status::text, error_code, attempt, output, model_id FROM ai_runs WHERE id = ${id}`;
  return r!;
}

async function events(id: string) {
  return temp.sql<
    { step: string; outcome: string; provider: string | null; detail: Record<string, unknown> }[]
  >`
    SELECT step, outcome, provider, detail FROM ai_run_events WHERE run_id = ${id} ORDER BY started_at, created_at`;
}

const geminiRoute = (extra: Record<string, unknown> = {}) => ({
  room_redesign: {
    primary: 'gemini',
    model_id: 'gemini-nano-banana-2.1',
    region: 'global',
    ...extra,
  },
});

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800007001');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  resetFakeFailures();
  await setting(temp.sql, 'ai.providers', {
    fake: { enabled: true },
    gemini: { enabled: true },
    'openai-image': { enabled: true },
  });
  await setting(temp.sql, 'ai.concurrency', { room_redesign: 4 });
  await temp.sql`UPDATE ai_runs SET status = 'done' WHERE status IN ('queued', 'running', 'partial')`;
});

describe('provider 4xx mapping in J-30 (debt 6, acceptance 4)', () => {
  it('a mocked Gemini 400 about the image ends INPUT_REJECTED after one attempt, no failover', async () => {
    await setting(
      temp.sql,
      'ai.routes',
      geminiRoute({ fallback: 'openai-image', fallback_model_id: 'gpt-image-2' }),
    );
    const calls: string[] = [];
    const openaiCalls: string[] = [];
    const registry = new AiRegistry([
      new GeminiAdapter(
        'k',
        provider(400, { error: { message: 'Unable to process input image.' } }, calls),
      ),
      new OpenAiImageAdapter('k', provider(200, {}, openaiCalls)),
    ]);
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    const out = await runAiJob(deps(registry), id);
    expect(out).toMatchObject({ status: 'failed', error_code: 'INPUT_REJECTED' });
    expect((await runRow(id)).attempt).toBe(1);
    expect(openaiCalls).toHaveLength(0);
  });

  it('a mocked Gemini 404 (unknown model) ends PROVIDER_BAD_REQUEST after one attempt', async () => {
    await setting(temp.sql, 'ai.routes', geminiRoute());
    const registry = new AiRegistry([
      new GeminiAdapter('k', provider(404, { error: { message: 'not found' } }, [])),
    ]);
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    expect(await runAiJob(deps(registry), id)).toMatchObject({
      error_code: 'PROVIDER_BAD_REQUEST',
    });
    expect((await runRow(id)).attempt).toBe(1);
  });

  it('a 401 or 403 is the only 4xx that ends NO_ADAPTER ("not set up")', async () => {
    await setting(temp.sql, 'ai.routes', geminiRoute());
    for (const status of [401, 403]) {
      const registry = new AiRegistry([new GeminiAdapter('k', provider(status, {}, []))]);
      const photo = await newFile(temp.sql, owner);
      const id = await newRun(temp.sql, owner, 'room_redesign', {
        inputs: [photo],
        params: { concepts: 1 },
      });
      expect(await runAiJob(deps(registry), id)).toMatchObject({ error_code: 'NO_ADAPTER' });
      expect((await runRow(id)).attempt).toBe(1);
    }
  });

  it('the fake bad_request and input_rejected hooks are not retried', async () => {
    await setting(temp.sql, 'ai.routes', {
      room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    });
    for (const [fail, code] of [
      ['bad_request', 'PROVIDER_BAD_REQUEST'],
      ['input_rejected', 'INPUT_REJECTED'],
    ] as const) {
      const photo = await newFile(temp.sql, owner);
      const id = await newRun(temp.sql, owner, 'room_redesign', {
        inputs: [photo],
        params: { concepts: 1, test: { fail } },
      });
      expect(await runAiJob(deps(new AiRegistry([new FakeAdapter()])), id)).toMatchObject({
        error_code: code,
      });
      expect((await runRow(id)).attempt).toBe(1);
    }
  });
});

describe('notes, roles, seeds and models recorded (E2, H)', () => {
  it('writes roles, model and notes to ai_run_events and the notes to ai_runs.output', async () => {
    await setting(temp.sql, 'ai.routes', geminiRoute());
    const registry = new AiRegistry([new GeminiAdapter('k', provider(200, geminiImage, []))]);
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1, seed: 1234 },
    });
    expect(await runAiJob(deps(registry), id)).toMatchObject({ status: 'done' });
    const row = await runRow(id);
    expect(row.output).toEqual({ notes: ['seed_unsupported'], seed_used: [null] });
    const call = (await events(id)).find((e) => e.step === 'provider_concept_1')!;
    expect(call).toMatchObject({ outcome: 'ok', provider: 'gemini' });
    expect(call.detail).toEqual({
      model: 'gemini-nano-banana-2.1',
      roles: [{ file_id: photo, role: 'room' }],
      notes: ['seed_unsupported'],
      seed_used: null,
    });
    expect(JSON.stringify(call.detail)).not.toContain('storage.test');
  });

  it('the fake echoes the seed into ai_run_outputs.seed_used', async () => {
    await setting(temp.sql, 'ai.routes', {
      room_redesign: { primary: 'fake', model_id: 'fake-image-1', region: 'local' },
    });
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 2, seed: 99 },
    });
    expect(await runAiJob(deps(new AiRegistry([new FakeAdapter()])), id)).toMatchObject({
      status: 'done',
    });
    const outs = await temp.sql<{ seed_used: string | null }[]>`
      SELECT seed_used::text FROM ai_run_outputs WHERE run_id = ${id} ORDER BY variant_index`;
    expect(outs.map((o) => o.seed_used)).toEqual(['99', '99']);
    expect((await runRow(id)).output).toEqual({ notes: [], seed_used: [99, 99] });
  });

  it('fails over on 5xx to the fallback with its own model id (fallback_model_id)', async () => {
    await setting(
      temp.sql,
      'ai.routes',
      geminiRoute({ fallback: 'openai-image', fallback_model_id: 'gpt-image-2' }),
    );
    const openaiCalls: string[] = [];
    const registry = new AiRegistry([
      new GeminiAdapter('k', provider(503, {}, [])),
      new OpenAiImageAdapter(
        'k',
        provider(200, { data: [{ b64_json: Buffer.from(OUT).toString('base64') }] }, openaiCalls),
      ),
    ]);
    const photo = await newFile(temp.sql, owner);
    const id = await newRun(temp.sql, owner, 'room_redesign', {
      inputs: [photo],
      params: { concepts: 1 },
    });
    expect(await runAiJob(deps(registry), id)).toMatchObject({ status: 'done' });
    const row = await runRow(id);
    expect(row.model_id).toBe('gpt-image-2');
    const ok = (await events(id)).find((e) => e.outcome === 'ok' && e.provider === 'openai-image')!;
    expect(ok.detail).toMatchObject({ model: 'gpt-image-2' });
    expect(openaiCalls.some((u) => u === 'https://api.openai.com/v1/images/edits')).toBe(true);
  });
});
