import { AiProviderError, ProviderFeatures, type ImageEditRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { aiAdapterNames, aiAdapters } from './adapters';
import { GEMINI_DEFAULT_IMAGE_MODEL, GeminiAdapter, imageSize, sizeLine } from './gemini';
import type { FetchLike } from './http';
import { solidPng } from './png';

const KEY = 'test-key-not-real';
const ROOM = solidPng(40, 30, [200, 180, 160]);
const OUT = solidPng(64, 48, [120, 100, 90]);

const req: ImageEditRequest = {
  capability: 'room_redesign',
  model_id: 'gemini-2.5-flash-image',
  prompt_version: 'p1',
  instruction: 'Keep the room and camera. Add framed art and a shelf.',
  images: [
    {
      file_id: '00000000-0000-4000-8000-000000000001',
      url: 'https://files.example/room.jpg?sig=1',
      mime: 'image/png',
      width: 40,
      height: 30,
      sha256: 'a'.repeat(64),
      role: 'room',
    },
  ],
  concepts: 1,
};

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, unknown> | null;
}

function stub(reply: unknown, status = 200, seen: Seen[] = []): FetchLike {
  return (url, init) => {
    seen.push({
      url,
      headers: new Headers(init.headers),
      body:
        typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
    });
    if (url.startsWith('https://files.example/')) {
      return Promise.resolve(new Response(Buffer.from(ROOM), { status: 200 }));
    }
    return Promise.resolve(
      new Response(JSON.stringify(reply), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
}

const imageReply = {
  candidates: [
    {
      content: {
        parts: [
          { text: 'Here is the design.' },
          { inlineData: { mimeType: 'image/png', data: Buffer.from(OUT).toString('base64') } },
        ],
      },
      finishReason: 'STOP',
    },
  ],
  usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 1290 },
  modelVersion: 'gemini-2.5-flash-image',
};

describe('GeminiAdapter', () => {
  it('registers only with its key, after Claude', () => {
    expect(aiAdapterNames('staging', {})).toEqual([]);
    expect(aiAdapterNames('staging', { GEMINI_API_KEY: KEY })).toEqual(['gemini']);
    expect(aiAdapterNames('staging', { ANTHROPIC_API_KEY: KEY, GEMINI_API_KEY: KEY })).toEqual([
      'anthropic',
      'gemini',
    ]);
    expect(aiAdapters('staging', { GEMINI_API_KEY: KEY }).map((a) => a.name)).toEqual(['gemini']);
  });

  it('sends the photo inline before the instruction and returns the image with its size', async () => {
    const seen: Seen[] = [];
    const out = await new GeminiAdapter(KEY, stub(imageReply, 200, seen)).editImage(req);
    expect(seen[0]!.url).toBe('https://files.example/room.jpg?sig=1');
    const call = seen[1]!;
    expect(call.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent',
    );
    expect(call.headers.get('x-goog-api-key')).toBe(KEY);
    const parts = (call.body!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(parts[0]).toEqual({
      inline_data: { mime_type: 'image/png', data: Buffer.from(ROOM).toString('base64') },
    });
    expect(parts[1]).toEqual({ text: req.instruction });
    expect(call.body!.generationConfig).toEqual({ responseModalities: ['IMAGE'] });
    expect(out.concepts).toHaveLength(1);
    expect(out.concepts[0]).toMatchObject({ mime: 'image/png', width: 64, height: 48 });
    expect(out.usage).toEqual({ tokens_in: 600, tokens_out: 1290, images_out: 1 });
    expect(out.provider).toBe('gemini');
  });

  it('a safety stop is a policy refusal and is never retried', async () => {
    const blocked = { candidates: [{ finishReason: 'IMAGE_SAFETY', content: { parts: [] } }] };
    await expect(new GeminiAdapter(KEY, stub(blocked)).editImage(req)).rejects.toMatchObject({
      kind: 'policy',
    });
    const prompt = { promptFeedback: { blockReason: 'SAFETY' } };
    await expect(new GeminiAdapter(KEY, stub(prompt)).editImage(req)).rejects.toMatchObject({
      kind: 'policy',
    });
  });

  it('maps statuses to kinds and keeps provider text out', async () => {
    const err = { error: { message: 'secret provider text' } };
    await expect(new GeminiAdapter(KEY, stub(err, 429)).editImage(req)).rejects.toMatchObject({
      kind: 'rate_limited',
    });
    await expect(new GeminiAdapter(KEY, stub(err, 503)).editImage(req)).rejects.toMatchObject({
      kind: 'unavailable',
    });
    const refused = new GeminiAdapter(KEY, stub(err, 400)).editImage(req);
    await expect(refused).rejects.toBeInstanceOf(AiProviderError);
    await expect(refused).rejects.not.toHaveProperty('message', expect.stringContaining('secret'));
  });

  it('a reply without an image is malformed', async () => {
    const textOnly = {
      candidates: [{ content: { parts: [{ text: 'no' }] }, finishReason: 'STOP' }],
    };
    await expect(new GeminiAdapter(KEY, stub(textOnly)).editImage(req)).rejects.toMatchObject({
      kind: 'malformed',
    });
  });

  it('refuses plain http photo links outside the private network', async () => {
    const bad = { ...req, images: [{ ...req.images[0]!, url: 'http://evil.example/x.jpg' }] };
    await expect(new GeminiAdapter(KEY, stub(imageReply)).editImage(bad)).rejects.toMatchObject({
      kind: 'refused',
    });
  });

  it('text operations are not routed here', async () => {
    const a = new GeminiAdapter(KEY, stub(imageReply));
    await expect(a.generateText({} as never)).rejects.toMatchObject({ kind: 'refused' });
  });

  it('estimates from the published per-image price', () => {
    const e = new GeminiAdapter(KEY).estimate('editImage', req);
    // USD 0.039 per image at 95.71 INR/USD is about 373 paise, plus a little input.
    expect(e.paise).toBeGreaterThanOrEqual(374);
    expect(e.paise).toBeLessThan(400);
    expect(e.basis).toContain('read 23 Nov 2026');
  });

  it('reads PNG and JPEG sizes', () => {
    expect(imageSize(OUT)).toEqual({ width: 64, height: 48 });
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58,
      0x03, 0x20, 0x03,
    ]);
    expect(imageSize(jpeg)).toEqual({ width: 800, height: 600 });
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  // ARD 03B (debt 16, debt 6) -------------------------------------------------------------------

  const ref = (n: number, role: ImageEditRequest['images'][number]['role']) => ({
    ...req.images[0]!,
    file_id: `00000000-0000-4000-8000-00000000000${n}`,
    url: `https://files.example/ref-${n}.png?sig=1`,
    role,
  });

  it('defaults to the verified recommended model, not the deprecated one', () => {
    expect(GEMINI_DEFAULT_IMAGE_MODEL).toBe('gemini-nano-banana-2.1');
    expect(GEMINI_DEFAULT_IMAGE_MODEL).not.toBe('gemini-2.5-flash-image');
  });

  it('orders parts by role: room, references with a role line, products, then the instruction; guides dropped', async () => {
    const seen: Seen[] = [];
    const out = await new GeminiAdapter(KEY, stub(imageReply, 200, seen)).editImage({
      ...req,
      model_id: 'gemini-nano-banana-2.1',
      images: [req.images[0]!, ref(2, 'product'), ref(3, 'reference_colour'), ref(4, 'guide')],
    });
    const call = seen.find((s) => s.url.includes('generativelanguage'))!;
    const parts = (call.body!.contents as { parts: Record<string, unknown>[] }[])[0]!.parts;
    expect(parts.map((p) => ('text' in p ? p.text : 'image'))).toEqual([
      'image',
      'Reference for colour only:',
      'image',
      'Product to place:',
      'image',
      req.instruction,
    ]);
    expect(seen.some((s) => s.url.includes('ref-4'))).toBe(false);
    expect(out.notes).toEqual(['guide_dropped']);
    expect(out.seed_used).toBeNull();
  });

  it('sends imageConfig only when an aspect or size is asked, and no size for the legacy model', async () => {
    const seen: Seen[] = [];
    await new GeminiAdapter(KEY, stub(imageReply, 200, seen)).editImage({
      ...req,
      model_id: 'gemini-nano-banana-2.1',
      output: { aspect: '4:3', long_edge: 2048 },
    });
    expect(seen[1]!.body!.generationConfig).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: '4:3', imageSize: '2K' },
    });
    const legacy: Seen[] = [];
    await new GeminiAdapter(KEY, stub(imageReply, 200, legacy)).editImage({
      ...req,
      output: { aspect: 'auto', long_edge: 1024 },
    });
    expect(legacy[1]!.body!.generationConfig).toEqual({ responseModalities: ['IMAGE'] });
  });

  it('refuses fields it cannot honour as bad_request', async () => {
    const a = new GeminiAdapter(KEY, stub(imageReply));
    const mask = { ...req.images[0]!, role: undefined } as never;
    await expect(a.editImage({ ...req, mask })).rejects.toMatchObject({
      kind: 'bad_request',
      message: 'mask_unsupported',
    });
    await expect(a.editImage({ ...req, seed: 4 })).rejects.toMatchObject({
      message: 'seed_unsupported',
    });
    await expect(a.editImage({ ...req, options: { quality: 'high' } })).rejects.toMatchObject({
      message: 'options_unsupported',
    });
    await expect(a.editImage({ ...req, output: { long_edge: 4096 } })).rejects.toMatchObject({
      message: 'long_edge_unsupported',
    });
  });

  it('maps 400 image, 400 other, 404, 401, 403, 402 and 413 without provider text', async () => {
    const cases: [number, string, string][] = [
      [400, 'Unable to process input image. Please retry.', 'input_rejected'],
      [400, 'Invalid value at generation_config secret', 'bad_request'],
      [404, 'models/x is not found secret', 'bad_request'],
      [422, 'secret', 'bad_request'],
      [401, 'API key not valid secret', 'refused'],
      [403, 'secret', 'refused'],
      [402, 'secret', 'unavailable'],
      [413, 'secret', 'oversize'],
    ];
    for (const [status, message, kind] of cases) {
      const p = new GeminiAdapter(KEY, stub({ error: { message } }, status)).editImage(req);
      await expect(p).rejects.toMatchObject({ kind });
      await expect(p).rejects.not.toHaveProperty('message', expect.stringContaining('secret'));
      await expect(p).rejects.not.toHaveProperty('message', expect.stringContaining('Unable'));
    }
    await expect(new GeminiAdapter(KEY, stub({}, 402)).editImage(req)).rejects.toMatchObject({
      message: 'provider_402',
    });
  });

  it('estimates by model and size line', () => {
    const a = new GeminiAdapter(KEY);
    expect(sizeLine(undefined)).toBe('1K');
    expect(sizeLine(1024)).toBe('1K');
    expect(sizeLine(1500)).toBe('2K');
    expect(sizeLine(3000)).toBe('4K');
    const k1 = a.estimate('editImage', { ...req, model_id: 'gemini-nano-banana-2.1' });
    const k2 = a.estimate('editImage', {
      ...req,
      model_id: 'gemini-nano-banana-2.1',
      output: { long_edge: 2048 },
    });
    // USD 0.0336 x 95.71 = 321.6 paise, USD 0.0504 x 95.71 = 482.4 paise, each plus about 19 paise of input.
    expect(k1.paise).toBeGreaterThanOrEqual(322);
    expect(k1.paise).toBeLessThan(345);
    expect(k2.paise).toBeGreaterThanOrEqual(483);
    expect(k2.paise).toBeLessThan(505);
    expect(k2.basis).toContain('2K');
  });

  it('publishes its features', () => {
    const f = ProviderFeatures.parse(new GeminiAdapter(KEY).features);
    expect(f).toMatchObject({
      ops: ['editImage', 'generateImage'],
      mask: 'none',
      seed: false,
      max_refs: 10,
      max_long_edge: 2048,
      n_per_call: 1,
      trains_on_inputs: false,
    });
    expect(f.aspects).toContain('16:9');
  });
});
