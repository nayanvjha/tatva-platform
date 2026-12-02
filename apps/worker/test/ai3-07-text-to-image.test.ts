import {
  AiRegistry,
  AnthropicAdapter,
  GeminiAdapter,
  OpenAiImageAdapter,
  solidPng,
  type FetchLike,
} from '@tatva/ai';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPERATION, runAiJob, type RunDeps } from '../src/ai/run';
import { MemoryStorage, newRun, newUser, setting } from './ard-helpers';

/**
 * AI3-07: text to image on the real Gemini and OpenAI image adapters over a stubbed fetch. The worker
 * maps `image_generate` to the port's `generateImage`; Gemini gets one `generateContent` call per
 * concept with no image part; a Gemini outage falls back to the OpenAI image adapter's
 * `/v1/images/generations`; Claude has no text to image, so a route on it ends "not set up".
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };
const OUT = Buffer.from(solidPng(64, 48, [150, 120, 90])).toString('base64');

interface Seen {
  url: string;
  body: string;
}

function stub(seen: Seen[], geminiStatus = 200): FetchLike {
  return (url, init) => {
    seen.push({ url, body: typeof init.body === 'string' ? init.body : '' });
    if (url.includes('generativelanguage.googleapis.com')) {
      if (geminiStatus !== 200)
        return Promise.resolve(new Response('{"error":{}}', { status: geminiStatus }));
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: { parts: [{ inlineData: { mimeType: 'image/png', data: OUT } }] },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 1290 },
          }),
          { status: 200 },
        ),
      );
    }
    if (url.startsWith('https://api.openai.com/v1/images/generations')) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: [{ b64_json: OUT }] }), { status: 200 }),
      );
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  };
}

const deps = (registry: AiRegistry): RunDeps => ({
  sql: temp.sql,
  storage: storage.asStorage(),
  registry,
  log,
  sleep: () => Promise.resolve(),
});

const concept = {
  instruction: 'A realistic product photograph of one piece of furniture.\nSubject: sofa.',
  concepts: 1,
  aspect: '1:1',
  concept: {
    category: 'furniture',
    brief: { category: 'furniture', subject: 'sofa' },
    prompt_version: 'furniture_concept.p1',
    rules: 0,
  },
};

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800017001');
  await setting(temp.sql, 'ai.providers', {
    gemini: { enabled: true },
    'openai-image': { enabled: true },
    anthropic: { enabled: true },
  });
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  await setting(temp.sql, 'ai.routes', {
    image_generate: {
      primary: 'gemini',
      model_id: 'gemini-nano-banana-2.1',
      fallback: 'openai-image',
      fallback_model_id: 'gpt-image-2',
      region: 'global',
    },
  });
});

describe('AI3-07 text to image in the worker', () => {
  it('maps image_generate to the port operation generateImage', () => {
    expect(OPERATION.image_generate).toBe('generateImage');
  });

  it('sends Gemini one generateContent call per concept with no image part and stores the results', async () => {
    const seen: Seen[] = [];
    const f = stub(seen);
    const registry = new AiRegistry([new GeminiAdapter('k', f), new OpenAiImageAdapter('k', f)]);
    const run = await newRun(temp.sql, owner, 'image_generate', {
      params: { ...concept, concepts: 2 },
    });
    expect(await runAiJob(deps(registry), run)).toEqual({ status: 'done' });
    const calls = seen.filter((s) => s.url.includes(':generateContent'));
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain('/v1beta/models/gemini-nano-banana-2.1:generateContent');
    const body = JSON.parse(calls[0]!.body) as {
      contents: { parts: Record<string, unknown>[] }[];
      generationConfig: Record<string, unknown>;
    };
    expect(body.contents[0]!.parts).toEqual([{ text: concept.instruction }]);
    expect(body.generationConfig).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '1:1' },
    });
    const [r] = await temp.sql<
      { provider: string; cost_paise: number }[]
    >`SELECT provider, cost_paise FROM ai_runs WHERE id = ${run}`;
    expect(r?.provider).toBe('gemini');
    // The cost is recorded in paise (an estimate from the adapter's price lines).
    expect(Number(r?.cost_paise)).toBeGreaterThan(0);
    const outs = await temp.sql<{ source_file_id: string | null }[]>`
      SELECT f.source_file_id FROM ai_run_outputs o JOIN files f ON f.id = o.file_id WHERE o.run_id = ${run}`;
    expect(outs.map((o) => o.source_file_id)).toEqual([null, null]);
  });

  it('falls back to the OpenAI image generations call when Gemini is unavailable', async () => {
    const seen: Seen[] = [];
    const f = stub(seen, 503);
    const registry = new AiRegistry([new GeminiAdapter('k', f), new OpenAiImageAdapter('k', f)]);
    const run = await newRun(temp.sql, owner, 'image_generate', { params: concept });
    expect(await runAiJob(deps(registry), run)).toEqual({ status: 'done' });
    const openai = seen.filter((s) => s.url.endsWith('/v1/images/generations'));
    expect(openai).toHaveLength(1);
    expect(JSON.parse(openai[0]!.body)).toEqual({
      model: 'gpt-image-2',
      prompt: concept.instruction,
      n: 1,
      size: '1024x1024',
      quality: 'medium',
      output_format: 'png',
      moderation: 'auto',
    });
    const [r] = await temp.sql<
      { provider: string }[]
    >`SELECT provider FROM ai_runs WHERE id = ${run}`;
    expect(r?.provider).toBe('openai-image');
  });

  it('the fallback takes a 4:3 idea too (fitted to its nearest documented size)', async () => {
    const seen: Seen[] = [];
    const f = stub(seen, 503);
    const registry = new AiRegistry([new GeminiAdapter('k', f), new OpenAiImageAdapter('k', f)]);
    const run = await newRun(temp.sql, owner, 'image_generate', {
      params: { ...concept, aspect: '4:3' },
    });
    expect(await runAiJob(deps(registry), run)).toEqual({ status: 'done' });
    const openai = seen.filter((s) => s.url.endsWith('/v1/images/generations'));
    expect(JSON.parse(openai[0]!.body)).toMatchObject({ size: '1536x1024' });
  });

  it('a concept run is not given the generic template in front; a plain run still is', async () => {
    await temp.sql`
      INSERT INTO ai_prompts (capability, version, owner, system, template, schema, active)
      VALUES ('image_generate', 'ai307-generic', 'test', '', 'GENERIC LEAD.', '{}', true)`;
    try {
      const seen: Seen[] = [];
      const f = stub(seen);
      const registry = new AiRegistry([new GeminiAdapter('k', f), new OpenAiImageAdapter('k', f)]);
      const words = (i: number) =>
        (
          JSON.parse(seen.filter((x) => x.url.includes(':generateContent'))[i]!.body) as {
            contents: { parts: { text?: string }[] }[];
          }
        ).contents[0]!.parts.at(-1)!.text;
      const idea = await newRun(temp.sql, owner, 'image_generate', { params: concept });
      expect(await runAiJob(deps(registry), idea)).toEqual({ status: 'done' });
      expect(words(0)).toBe(concept.instruction);
      const plain = await newRun(temp.sql, owner, 'image_generate', {
        params: { instruction: 'A sage kitchen', concepts: 1 },
      });
      expect(await runAiJob(deps(registry), plain)).toEqual({ status: 'done' });
      expect(words(1)).toBe('GENERIC LEAD. A sage kitchen');
    } finally {
      await temp.sql`DELETE FROM ai_prompts WHERE version = 'ai307-generic'`;
    }
  });

  it('AI3-11: a planned-room concept (spatial_plan) is not given the generic template either', async () => {
    await temp.sql`
      INSERT INTO ai_prompts (capability, version, owner, system, template, schema, active)
      VALUES ('image_generate', 'ai311-generic', 'test', '', 'GENERIC LEAD.', '{}', true)`;
    try {
      const seen: Seen[] = [];
      const f = stub(seen);
      const registry = new AiRegistry([new GeminiAdapter('k', f), new OpenAiImageAdapter('k', f)]);
      const instruction =
        'A realistic interior photograph of one room.\nRoom: bedroom.\nLayout to follow (keep every piece where it is said to be):\n- The bed has its headboard against the right wall, halfway along, with open floor at its foot.';
      const run = await newRun(temp.sql, owner, 'image_generate', {
        params: {
          instruction,
          concepts: 1,
          spatial_plan: {
            design_project_id: '00000000-0000-4000-8000-000000000311',
            prompt_version: 'spatial_plan.p1',
            layout_lines: 1,
            rules: 0,
          },
        },
      });
      expect(await runAiJob(deps(registry), run)).toEqual({ status: 'done' });
      const sent = seen.filter((x) => x.url.includes(':generateContent'));
      const text = (
        JSON.parse(sent.at(-1)!.body) as { contents: { parts: { text?: string }[] }[] }
      ).contents[0]!.parts.at(-1)!.text;
      expect(text).toBe(instruction);
    } finally {
      await temp.sql`DELETE FROM ai_prompts WHERE version = 'ai311-generic'`;
    }
  });

  it('Claude has no text to image: a route on it ends the run "not set up" (NO_ADAPTER)', async () => {
    const seen: Seen[] = [];
    await setting(temp.sql, 'ai.routes', {
      image_generate: { primary: 'anthropic', model_id: 'claude-sonnet-5-5', region: 'global' },
    });
    const registry = new AiRegistry([new AnthropicAdapter('k', stub(seen))]);
    const run = await newRun(temp.sql, owner, 'image_generate', { params: concept });
    expect(await runAiJob(deps(registry), run)).toMatchObject({
      status: 'failed',
      error_code: 'NO_ADAPTER',
    });
    expect(seen).toEqual([]);
  });
});
