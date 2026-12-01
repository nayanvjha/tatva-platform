import { AiProviderError, type ImageGenerateRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { AnthropicAdapter } from './anthropic';
import { GeminiAdapter } from './gemini';
import type { FetchLike } from './http';
import { OpenAiImageAdapter } from './openai-image';
import { solidPng } from './png';

/** AI3-07: `generateImage` request shapes on the Gemini and OpenAI image adapters (mocked fetch only). */

const KEY = 'test-key-not-real';
const OUT = Buffer.from(solidPng(64, 48, [120, 100, 90])).toString('base64');
const REF = solidPng(20, 20, [1, 2, 3]);

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, unknown> | null;
}

function stub(reply: unknown, seen: Seen[], status = 200): FetchLike {
  return (url, init) => {
    seen.push({
      url,
      headers: new Headers(init.headers),
      body:
        typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    });
    if (url.startsWith('https://files.example/'))
      return Promise.resolve(new Response(Buffer.from(REF), { status: 200 }));
    return Promise.resolve(new Response(JSON.stringify(reply), { status }));
  };
}

const geminiReply = {
  candidates: [
    {
      content: { parts: [{ inlineData: { mimeType: 'image/png', data: OUT } }] },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 1290 },
  modelVersion: 'gemini-nano-banana-2.1',
};

const base: ImageGenerateRequest = {
  capability: 'image_generate',
  model_id: 'gemini-nano-banana-2.1',
  prompt_version: 'furniture_concept.p1',
  instruction: 'A realistic product photograph of one piece of furniture.\nSubject: sofa.',
  concepts: 1,
};

const ref = (role: 'reference_style' | 'room') => ({
  file_id: '00000000-0000-4000-8000-000000000001',
  url: 'https://files.example/ref.png?sig=1',
  mime: 'image/png' as const,
  width: 20,
  height: 20,
  sha256: 'a'.repeat(64),
  role,
});

describe('GeminiAdapter.generateImage', () => {
  it('sends generateContent with only the words (no image part), the aspect and the size line', async () => {
    const seen: Seen[] = [];
    const a = new GeminiAdapter(KEY, stub(geminiReply, seen));
    const r = await a.generateImage({
      ...base,
      concepts: 2,
      output: { aspect: '4:3', long_edge: 2048 },
    });
    expect(seen).toHaveLength(2);
    expect(seen[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent',
    );
    expect(seen[0]!.headers.get('x-goog-api-key')).toBe(KEY);
    expect(seen[0]!.body).toEqual({
      contents: [{ role: 'user', parts: [{ text: base.instruction }] }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: '4:3', imageSize: '2K' },
      },
    });
    expect(r).toMatchObject({
      provider: 'gemini',
      model_id: 'gemini-nano-banana-2.1',
      usage: { images_out: 2, tokens_in: 60, tokens_out: 2580 },
    });
    expect(r.concepts[0]).toMatchObject({ mime: 'image/png', width: 64, height: 48 });
  });

  it('puts style references first after their role line, drops a room picture, folds the negative', async () => {
    const seen: Seen[] = [];
    const a = new GeminiAdapter(KEY, stub(geminiReply, seen));
    const r = await a.generateImage({
      ...base,
      negative: 'gold trim',
      references: [ref('reference_style'), ref('room')],
    });
    const call = seen.find((s) => s.url.includes(':generateContent'))!;
    const parts = (call.body!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(parts.map((p) => Object.keys(p)[0])).toEqual(['text', 'inline_data', 'text']);
    expect(parts[0]).toEqual({ text: 'Reference for style only:' });
    expect(parts[2]).toEqual({ text: `${base.instruction} Do not show: gold trim.` });
    expect(r.notes).toEqual(expect.arrayContaining(['reference_dropped', 'negative_folded']));
  });

  it('refuses what it does not document: a seed, an aspect, a long edge over 2048', async () => {
    const a = new GeminiAdapter(KEY, stub(geminiReply, []));
    await expect(a.generateImage({ ...base, seed: 7 })).rejects.toMatchObject({
      kind: 'bad_request',
    });
    await expect(
      a.generateImage({ ...base, output: { aspect: '5:4' as never } }),
    ).rejects.toBeInstanceOf(AiProviderError);
    await expect(a.generateImage({ ...base, output: { long_edge: 4096 } })).rejects.toMatchObject({
      kind: 'bad_request',
    });
  });

  it('a safety stop is a policy error, never provider text', async () => {
    const a = new GeminiAdapter(KEY, stub({ candidates: [{ finishReason: 'IMAGE_SAFETY' }] }, []));
    await expect(a.generateImage(base)).rejects.toMatchObject({ kind: 'policy' });
  });

  it('prices a generation like an edit with no input picture (paise, estimate)', () => {
    const a = new GeminiAdapter(KEY);
    const e = a.estimate('generateImage', { ...base, concepts: 2 });
    const tokens = Math.ceil(base.instruction.length / 4);
    expect(e.paise).toBe(Math.ceil(2 * (0.0336 + (tokens * 1.5) / 1_000_000) * 95.71 * 100));
    expect(e.basis).toContain('gemini-nano-banana-2.1');
  });
});

describe('OpenAiImageAdapter.generateImage (fallback)', () => {
  it('posts JSON to /v1/images/generations with the documented fields and reads b64_json', async () => {
    const seen: Seen[] = [];
    const a = new OpenAiImageAdapter(
      KEY,
      stub({ data: [{ b64_json: OUT }, { b64_json: OUT }], usage: { input_tokens: 20 } }, seen),
    );
    const r = await a.generateImage({
      ...base,
      model_id: 'gpt-image-2',
      concepts: 2,
      output: { aspect: '3:2' },
      references: [ref('reference_style')],
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe('https://api.openai.com/v1/images/generations');
    expect(seen[0]!.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(seen[0]!.body).toEqual({
      model: 'gpt-image-2',
      prompt: base.instruction,
      n: 2,
      size: '1536x1024',
      quality: 'medium',
      output_format: 'png',
      moderation: 'auto',
    });
    expect(r).toMatchObject({ provider: 'openai-image', usage: { images_out: 2, tokens_in: 20 } });
    expect(r.notes).toContain('reference_dropped');
  });

  it('fits an aspect it has no size for (4:3) to the nearest documented size, with a note', async () => {
    const seen: Seen[] = [];
    const a = new OpenAiImageAdapter(KEY, stub({ data: [{ b64_json: OUT }] }, seen));
    const r = await a.generateImage({
      ...base,
      model_id: 'gpt-image-2',
      output: { aspect: '4:3' },
    });
    expect(seen[0]!.body).toMatchObject({ size: '1536x1024' });
    expect(r.notes).toContain('aspect_fitted:4:3:1536x1024');
  });

  it('prices output images only (no input picture is sent)', () => {
    const a = new OpenAiImageAdapter(KEY);
    const e = a.estimate('generateImage', { ...base, model_id: 'gpt-image-2', concepts: 3 });
    expect(e.paise).toBe(Math.ceil(3 * 0.053 * 95.71 * 100));
  });
});

describe('Claude refuses text to image', () => {
  it('has no generateImage and does not list it', () => {
    const a = new AnthropicAdapter(KEY, stub({}, []));
    expect('generateImage' in a).toBe(false);
    expect(a.features.ops).not.toContain('generateImage');
  });
});
