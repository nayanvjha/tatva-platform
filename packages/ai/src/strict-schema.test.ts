/* eslint-disable @typescript-eslint/no-explicit-any -- test reads untyped request bodies */
import { AiProviderError, type StructuredRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { AnthropicAdapter } from './anthropic';
import type { FetchLike } from './http';
import { nativeSchemaCapabilities, toStrictSchema, UnsupportedSchemaError } from './strict-schema';

describe('toStrictSchema (AI3-01)', () => {
  it('closes every object and moves unsupported limits into the description', () => {
    const input = {
      type: 'object',
      required: ['notes'],
      properties: {
        notes: { type: 'string', maxLength: 300, description: 'Short notes.' },
        score: { type: 'integer', minimum: 1, maximum: 5 },
        tags: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: { type: 'string', pattern: '^[a-z]+$' },
        },
        nested: {
          type: 'object',
          properties: { a: { type: 'string', format: 'color' } },
          additionalProperties: true,
        },
        when: { type: 'string', format: 'date' },
      },
    };
    const out = toStrictSchema(input) as Record<string, any>;
    expect(out.additionalProperties).toBe(false);
    expect(out.properties.nested.additionalProperties).toBe(false);
    expect(out.properties.notes).toEqual({
      type: 'string',
      description: 'Short notes. (at most 300 characters)',
    });
    expect(out.properties.score.description).toBe('(at least 1; at most 5)');
    expect(out.properties.score.minimum).toBeUndefined();
    expect(out.properties.tags.minItems).toBeUndefined();
    expect(out.properties.tags.description).toBe('(at least 2 items; at most 4 items)');
    expect(out.properties.tags.items.pattern).toBeUndefined();
    expect(out.properties.nested.properties.a.format).toBeUndefined();
    expect(out.properties.when.format).toBe('date');
    // The input is not mutated.
    expect(input.properties.notes.maxLength).toBe(300);
  });

  it('keeps enums, anyOf and small minItems', () => {
    const out = toStrictSchema({
      type: 'object',
      properties: {
        kind: { enum: ['a', 'b'] },
        either: {
          anyOf: [{ type: 'string' }, { type: 'object', properties: { x: { type: 'number' } } }],
        },
        list: { type: 'array', minItems: 1, items: { type: 'string' } },
      },
    }) as Record<string, any>;
    expect(out.properties.kind.enum).toEqual(['a', 'b']);
    expect(out.properties.either.anyOf[1].additionalProperties).toBe(false);
    expect(out.properties.list.minItems).toBe(1);
  });

  it('refuses a recursive schema', () => {
    expect(() =>
      toStrictSchema({
        type: 'object',
        properties: { node: { $ref: '#/$defs/node' } },
        $defs: { node: { type: 'object', properties: { child: { $ref: '#/$defs/node' } } } },
      }),
    ).toThrow(UnsupportedSchemaError);
  });

  it('turns oneOf into anyOf', () => {
    const out = toStrictSchema({
      type: 'object',
      properties: { op: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
    }) as Record<string, any>;
    expect(out.properties.op.oneOf).toBeUndefined();
    expect(out.properties.op.anyOf).toHaveLength(2);
  });

  it('refuses an untyped property and too many unions (stays on legacy)', () => {
    expect(() => toStrictSchema({ type: 'object', properties: { anything: {} } })).toThrow(
      UnsupportedSchemaError,
    );
    const many = Object.fromEntries(
      Array.from({ length: 17 }, (_, i) => [`p${i}`, { type: ['string', 'null'] }]),
    );
    expect(() => toStrictSchema({ type: 'object', properties: many })).toThrow(/17 union/);
    const sixteen = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`p${i}`, { type: ['string', 'null'] }]),
    );
    expect(() => toStrictSchema({ type: 'object', properties: sixteen })).not.toThrow();
  });

  it('reads the per-capability switch', () => {
    expect(nativeSchemaCapabilities(undefined)).toEqual(new Set());
    expect(nativeSchemaCapabilities('room_check, design_turn')).toEqual(
      new Set(['room_check', 'design_turn']),
    );
    expect(nativeSchemaCapabilities('all')).toBe('all');
  });
});

const req: StructuredRequest = {
  capability: 'room_check',
  model_id: 'claude-sonnet-5-5',
  prompt_version: 'j1',
  system: 'Judge the pair.',
  user_text: 'Before and after',
  images: [],
  schema: { type: 'object', properties: { notes: { type: 'string', maxLength: 300 } } },
  max_output_tokens: 500,
};

function reply(text: string) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 10 },
  };
}

function scripted(responses: Array<[number, unknown]>, bodies: Record<string, any>[]): FetchLike {
  let i = 0;
  return (_url, init) => {
    bodies.push(
      JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Record<string, any>,
    );
    const [status, payload] = responses[Math.min(i++, responses.length - 1)]!;
    return Promise.resolve(
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
}

describe('AnthropicAdapter native structured output (AI3-01)', () => {
  it('stays on the legacy mode unless the capability is switched on', async () => {
    const bodies: Record<string, any>[] = [];
    const a = new AnthropicAdapter('k', scripted([[200, reply('{"notes":"ok"}')]], bodies));
    await a.generateText(req);
    expect(bodies[0]!.output_config.format).toBeUndefined();
    expect(bodies[0]!.system).toContain('must match this JSON schema');
  });

  it('sends output_config.format and no schema text when switched on', async () => {
    const bodies: Record<string, any>[] = [];
    const a = new AnthropicAdapter('k', scripted([[200, reply('{"notes":"ok"}')]], bodies), {
      nativeSchema: 'room_check',
    });
    const out = await a.generateText(req);
    expect(out.output).toEqual({ notes: 'ok' });
    expect(bodies[0]!.output_config.format.type).toBe('json_schema');
    expect(bodies[0]!.output_config.format.schema.additionalProperties).toBe(false);
    expect(bodies[0]!.output_config.format.schema.properties.notes.description).toContain(
      'at most 300 characters',
    );
    expect(bodies[0]!.system).not.toContain('must match this JSON schema');
    expect(bodies[0]!.fallbacks).toBe('default');
  });

  it('retries once on the legacy mode when the native request is refused with 400', async () => {
    const bodies: Record<string, any>[] = [];
    const err = {
      type: 'error',
      error: { type: 'invalid_request_error', message: 'schema not supported' },
    };
    const a = new AnthropicAdapter(
      'k',
      scripted(
        [
          [400, err],
          [200, reply('{"notes":"ok"}')],
        ],
        bodies,
      ),
      {
        nativeSchema: 'all',
      },
    );
    const out = await a.generateText(req);
    expect(out.output).toEqual({ notes: 'ok' });
    expect(bodies).toHaveLength(2);
    expect(bodies[1]!.output_config.format).toBeUndefined();
    // The refused capability and version stay on legacy: the next run makes one call only.
    await a.generateText(req);
    expect(bodies).toHaveLength(3);
    expect(bodies[2]!.output_config.format).toBeUndefined();
  });

  it('does not retry other failures', async () => {
    const bodies: Record<string, any>[] = [];
    const a = new AnthropicAdapter(
      'k',
      scripted(
        [[429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }]],
        bodies,
      ),
      {
        nativeSchema: 'all',
      },
    );
    await expect(a.generateText(req)).rejects.toBeInstanceOf(AiProviderError);
    expect(bodies).toHaveLength(1);
  });
});
