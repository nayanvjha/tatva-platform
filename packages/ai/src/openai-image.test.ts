import { ProviderFeatures, type ImageEditRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { aiAdapterNames, aiAdapters } from './adapters';
import type { FetchLike } from './http';
import { OpenAiImageAdapter, openAiSize } from './openai-image';
import { encodePng, solidPng } from './png';

/** ARD 03B: the OpenAI GPT Image adapter, with a mocked fetch only (no network). */

const KEY = 'test-key-not-real';
const BASE = solidPng(48, 32, [200, 180, 160]);
const MASK = encodePng(48, 32, 4, new Uint8Array(48 * 32 * 4));
const OUT = solidPng(96, 64, [10, 20, 30]);

const img = (
  n: number,
  role: ImageEditRequest['images'][number]['role'],
  mime: 'image/png' | 'image/jpeg' = 'image/png',
) => ({
  file_id: `00000000-0000-4000-8000-00000000000${n}`,
  url: `https://files.example/${n}.${mime === 'image/png' ? 'png' : 'jpg'}?sig=1`,
  mime,
  width: 48,
  height: 32,
  sha256: 'b'.repeat(64),
  role,
});

const req: ImageEditRequest = {
  capability: 'room_edit',
  model_id: 'gpt-image-2',
  prompt_version: 'p1',
  instruction: 'Replace the sofa with a green velvet one.',
  images: [img(1, 'base'), img(2, 'reference_material')],
  concepts: 2,
  mask: { ...img(9, 'base'), url: 'https://files.example/mask.png?sig=1' },
};

interface Seen {
  url: string;
  headers: Headers;
  form: [string, string | { name: string; type: string; size: number }][];
}

function stub(reply: unknown, status = 200, seen: Seen[] = []): FetchLike {
  return (url, init) => {
    const form: Seen['form'] = [];
    if (init.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) {
        form.push([k, typeof v === 'string' ? v : { name: v.name, type: v.type, size: v.size }]);
      }
    }
    seen.push({ url, headers: new Headers(init.headers), form });
    if (url.startsWith('https://files.example/')) {
      return Promise.resolve(
        new Response(Buffer.from(url.includes('mask') ? MASK : BASE), { status: 200 }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify(reply), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
}

const reply = (n: number) => ({
  data: Array.from({ length: n }, () => ({ b64_json: Buffer.from(OUT).toString('base64') })),
  usage: { input_tokens: 900, output_tokens: 4000 },
});

describe('OpenAiImageAdapter (ARD 03B)', () => {
  it('registers only with OPENAI_API_KEY', () => {
    expect(aiAdapterNames('staging', {})).toEqual([]);
    expect(aiAdapterNames('staging', { OPENAI_API_KEY: KEY })).toEqual(['openai-image']);
    expect(aiAdapters('staging', { OPENAI_API_KEY: KEY }).map((a) => a.name)).toEqual([
      'openai-image',
    ]);
  });

  it('posts multipart fields in order: model, images base first, mask, prompt, n, size, quality, format, moderation', async () => {
    const seen: Seen[] = [];
    const out = await new OpenAiImageAdapter(KEY, stub(reply(2), 200, seen)).editImage(req);
    const call = seen.find((s) => s.url === 'https://api.openai.com/v1/images/edits')!;
    expect(call.headers.get('authorization')).toBe(`Bearer ${KEY}`);
    expect(call.form.map(([k]) => k)).toEqual([
      'model',
      'image[]',
      'image[]',
      'mask',
      'prompt',
      'n',
      'size',
      'quality',
      'output_format',
      'moderation',
    ]);
    const field = (k: string) => call.form.find(([n]) => n === k)![1];
    expect(field('model')).toBe('gpt-image-2');
    expect(call.form[1]![1]).toMatchObject({
      name: 'image-1.png',
      type: 'image/png',
      size: BASE.length,
    });
    expect(field('mask')).toMatchObject({ name: 'mask.png', type: 'image/png', size: MASK.length });
    expect(field('n')).toBe('2');
    expect(field('size')).toBe('1536x1024');
    expect(field('quality')).toBe('medium');
    expect(field('output_format')).toBe('png');
    expect(field('moderation')).toBe('auto');
    expect(call.form.some(([k]) => k === 'input_fidelity')).toBe(false);
    expect(out.concepts).toHaveLength(2);
    expect(out.concepts[0]).toMatchObject({ mime: 'image/png', width: 96, height: 64 });
    expect(out.usage).toEqual({ tokens_in: 900, tokens_out: 4000, images_out: 2 });
    expect(out.seed_used).toBeNull();
  });

  it('refuses a mask over a non-PNG base before any call', async () => {
    const seen: Seen[] = [];
    const bad = { ...req, images: [img(1, 'base', 'image/jpeg')] };
    await expect(
      new OpenAiImageAdapter(KEY, stub(reply(1), 200, seen)).editImage(bad),
    ).rejects.toMatchObject({
      kind: 'bad_request',
      message: 'mask_requires_png_base',
    });
    expect(seen).toHaveLength(0);
  });

  it('maps n and size; ignores input_fidelity on gpt-image-2 with a note; sends it on other models', async () => {
    expect(openAiSize('1:1', 10, 10)).toBe('1024x1024');
    expect(openAiSize('2:3', 10, 10)).toBe('1024x1536');
    expect(openAiSize(undefined, 1600, 900)).toBe('1536x1024');
    expect(openAiSize('auto', 900, 1600)).toBe('1024x1536');
    const seen: Seen[] = [];
    const out = await new OpenAiImageAdapter(KEY, stub(reply(1), 200, seen)).editImage({
      ...req,
      mask: undefined,
      concepts: 1,
      output: { aspect: '1:1' },
      options: { quality: 'high', input_fidelity: 'high', moderation: 'low' },
    });
    const call = seen.find((s) => s.url.includes('/v1/images/edits'))!;
    expect(call.form.find(([k]) => k === 'size')![1]).toBe('1024x1024');
    expect(call.form.find(([k]) => k === 'quality')![1]).toBe('high');
    expect(call.form.find(([k]) => k === 'moderation')![1]).toBe('low');
    expect(out.notes).toContain('option_ignored:input_fidelity');
    const seen2: Seen[] = [];
    await new OpenAiImageAdapter(KEY, stub(reply(1), 200, seen2)).editImage({
      ...req,
      model_id: 'gpt-image-1.5',
      mask: undefined,
      concepts: 1,
      options: { input_fidelity: 'high' },
    });
    expect(
      seen2.find((s) => s.url.includes('/edits'))!.form.find(([k]) => k === 'input_fidelity')![1],
    ).toBe('high');
  });

  it('maps statuses without provider text', async () => {
    const cases: [number, string, string][] = [
      [400, 'Invalid image file or mode for image 1 secret', 'input_rejected'],
      [400, "Invalid value for 'size' secret", 'bad_request'],
      [404, 'secret', 'bad_request'],
      [401, 'secret', 'refused'],
      [403, 'Your organization must be verified secret', 'refused'],
      [413, 'secret', 'oversize'],
      [429, 'secret', 'rate_limited'],
      [500, 'secret', 'unavailable'],
    ];
    for (const [status, message, kind] of cases) {
      const p = new OpenAiImageAdapter(KEY, stub({ error: { message } }, status)).editImage({
        ...req,
        mask: undefined,
      });
      await expect(p).rejects.toMatchObject({ kind });
      await expect(p).rejects.not.toHaveProperty('message', expect.stringContaining('secret'));
    }
  });

  it('a reply without b64_json is malformed; text operations are refused', async () => {
    await expect(
      new OpenAiImageAdapter(KEY, stub({ data: [{}] })).editImage({ ...req, mask: undefined }),
    ).rejects.toMatchObject({ kind: 'malformed' });
    await expect(new OpenAiImageAdapter(KEY).generateText({} as never)).rejects.toMatchObject({
      kind: 'refused',
      message: 'unsupported_operation',
    });
  });

  it('estimates from the gpt-image-2 table by quality and size', () => {
    const a = new OpenAiImageAdapter(KEY);
    const medium = a.estimate('editImage', {
      ...req,
      concepts: 1,
      mask: undefined,
      images: [img(1, 'base')],
    });
    // 1536x1024 medium USD 0.041 plus one input image (1600 tokens x USD 8 per M = USD 0.0128), x 95.71.
    expect(medium.paise).toBe(Math.ceil((0.041 + 0.0128) * 95.71 * 100));
    const high = a.estimate('editImage', {
      ...req,
      concepts: 1,
      mask: undefined,
      images: [img(1, 'base')],
      output: { aspect: '1:1' },
      options: { quality: 'high' },
    });
    expect(high.paise).toBe(Math.ceil((0.211 + 0.0128) * 95.71 * 100));
    expect(high.basis).toContain('read 23 Nov 2026');
  });

  it('publishes its features', () => {
    expect(ProviderFeatures.parse(new OpenAiImageAdapter(KEY).features)).toMatchObject({
      ops: ['editImage', 'generateImage'],
      mask: 'guidance',
      seed: false,
      max_refs: 4,
      aspects: ['1:1', '3:2', '2:3'],
      max_long_edge: 1536,
      n_per_call: 4,
      trains_on_inputs: false,
    });
  });
});
