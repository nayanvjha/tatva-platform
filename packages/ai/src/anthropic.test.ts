import { AiProviderError, type StructuredRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { aiAdapterNames, aiAdapters, createAiRegistry } from './adapters';
import { AnthropicAdapter, parseJsonReply } from './anthropic';
import type { FetchLike } from './http';

const KEY = 'test-key-not-real';

const req: StructuredRequest = {
  capability: 'room_analysis',
  model_id: 'claude-opus-5-5',
  prompt_version: 'v1',
  system: 'Describe the room.',
  user_text: 'Living room',
  images: [
    {
      file_id: '00000000-0000-4000-8000-000000000001',
      url: 'https://bucket.example/room.jpg',
      mime: 'image/jpeg',
      width: 1200,
      height: 900,
      sha256: 'a'.repeat(64),
    },
  ],
  schema: { type: 'object', properties: { style: { type: 'string' } } },
  max_output_tokens: 1000,
};

function message(text: string, stop_reason = 'end_turn') {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text }],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 120, output_tokens: 40 },
  };
}

interface Seen {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function stub(status: number, payload: unknown, seen: Seen[] = []): FetchLike {
  return (url, init) => {
    seen.push({
      url,
      headers: new Headers(init.headers),
      body: JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Record<string, unknown>,
    });
    return Promise.resolve(
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json', 'request-id': 'req_1' },
      }),
    );
  };
}

async function kindOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (err) {
    expect(err).toBeInstanceOf(AiProviderError);
    return (err as AiProviderError).kind;
  }
}

describe('AnthropicAdapter (EC-009a)', () => {
  it('sends one Messages call and returns the parsed JSON with usage', async () => {
    const seen: Seen[] = [];
    const adapter = new AnthropicAdapter(KEY, stub(200, message('{"style":"modern"}'), seen));
    const result = await adapter.analyseImage(req);
    expect(result).toMatchObject({
      output: { style: 'modern' },
      usage: { tokens_in: 120, tokens_out: 40, images_out: 0 },
      provider: 'anthropic',
      model_id: 'claude-opus-5-5',
      region: 'global',
    });
    expect(seen).toHaveLength(1);
    const call = seen[0]!;
    expect(call.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    expect(call.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(call.body).toMatchObject({
      model: 'claude-opus-5-5',
      fallbacks: 'default',
      output_config: { effort: 'medium' },
    });
    expect(String(call.body.system)).toContain('"style"');
    expect(call.body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'url', url: 'https://bucket.example/room.jpg' } },
          { type: 'text', text: 'Living room' },
        ],
      },
    ]);
  });

  it('reads JSON inside a fenced block', async () => {
    const adapter = new AnthropicAdapter(
      KEY,
      stub(200, message('Here it is:\n```json\n{"style":"warm"}\n```')),
    );
    expect((await adapter.generateText(req)).output).toEqual({ style: 'warm' });
  });

  it('maps a refusal, a cut-off reply and a non-JSON reply to error kinds', async () => {
    expect(
      await kindOf(new AnthropicAdapter(KEY, stub(200, message('', 'refusal'))).generateText(req)),
    ).toBe('policy');
    expect(
      await kindOf(
        new AnthropicAdapter(KEY, stub(200, message('{"a":', 'max_tokens'))).generateText(req),
      ),
    ).toBe('malformed');
    expect(
      await kindOf(new AnthropicAdapter(KEY, stub(200, message('no json'))).generateText(req)),
    ).toBe('malformed');
  });

  it('maps HTTP failures to retry kinds without retrying itself', async () => {
    const err = { type: 'error', error: { type: 'x', message: 'provider text' } };
    const seen: Seen[] = [];
    expect(await kindOf(new AnthropicAdapter(KEY, stub(429, err, seen)).generateText(req))).toBe(
      'rate_limited',
    );
    expect(seen).toHaveLength(1);
    expect(await kindOf(new AnthropicAdapter(KEY, stub(529, err)).generateText(req))).toBe(
      'unavailable',
    );
    // ARD 03B (debt 6): a 400 is a bad request, not "not set up"; 401 and 403 stay refused.
    expect(await kindOf(new AnthropicAdapter(KEY, stub(400, err)).generateText(req))).toBe(
      'bad_request',
    );
    expect(await kindOf(new AnthropicAdapter(KEY, stub(404, err)).generateText(req))).toBe(
      'bad_request',
    );
    expect(await kindOf(new AnthropicAdapter(KEY, stub(401, err)).generateText(req))).toBe(
      'refused',
    );
    expect(await kindOf(new AnthropicAdapter(KEY, stub(403, err)).generateText(req))).toBe(
      'refused',
    );
    const image = { type: 'error', error: { type: 'x', message: 'Could not process image' } };
    expect(await kindOf(new AnthropicAdapter(KEY, stub(400, image)).generateText(req))).toBe(
      'input_rejected',
    );
  });

  it('never leaks provider text in the error message', async () => {
    const err = { type: 'error', error: { type: 'x', message: 'secret provider text' } };
    try {
      await new AnthropicAdapter(KEY, stub(400, err)).generateText(req);
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('secret provider text');
    }
  });

  it('refuses image editing (Claude does not make images)', async () => {
    const adapter = new AnthropicAdapter(KEY, stub(200, {}));
    expect(
      await kindOf(
        adapter.editImage({
          capability: 'room_redesign',
          model_id: 'claude-opus-5-5',
          prompt_version: 'v1',
          instruction: 'x',
          images: req.images.map((i) => ({ ...i, role: 'room' as const })),
          concepts: 1,
        }),
      ),
    ).toBe('refused');
  });

  it('estimates a cost with its price basis', () => {
    const est = new AnthropicAdapter(KEY, stub(200, {})).estimate('analyseImage', req);
    expect(est.paise).toBeGreaterThan(0);
    expect(est.basis).toContain('95.71');
  });

  it('parseJsonReply rejects text with no object', () => {
    expect(() => parseJsonReply('nothing')).toThrow(AiProviderError);
  });
});

describe('Claude registration (EC-009a)', () => {
  it('registers only where the key is set, on every environment', () => {
    expect(aiAdapterNames('staging')).toEqual([]);
    expect(aiAdapterNames('production', { ANTHROPIC_API_KEY: KEY })).toEqual(['anthropic']);
    expect(aiAdapterNames('test', { ANTHROPIC_API_KEY: KEY })).toEqual(['fake', 'anthropic']);
    expect(aiAdapters('staging', { ANTHROPIC_API_KEY: KEY }).map((a) => a.name)).toEqual([
      'anthropic',
    ]);
    expect(createAiRegistry('production', { ANTHROPIC_API_KEY: KEY }).names()).toEqual([
      'anthropic',
    ]);
  });
});
