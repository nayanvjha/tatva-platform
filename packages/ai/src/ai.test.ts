import { AiProviderError, type ProviderSafety, type StructuredRequest } from '@tatva/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAdapter, resetFakeFailures } from './fake';
import { checkUrl, safeFetch } from './http';
import { stripPii, stripPiiDeep, REDACTED_EMAIL, REDACTED_PHONE } from './pii';
import { redactForLog } from './redact';
import { AiRegistry, dataLeavesIndia } from './registry';
import { checkBusinessRules, checkSchema, validateOutput } from './validate';

const img = {
  file_id: '00000000-0000-4000-8000-000000000001',
  url: 'https://s/x',
  mime: 'image/jpeg' as const,
  width: 800,
  height: 600,
  sha256: 'a'.repeat(64),
};
const req = (over: Partial<StructuredRequest> = {}): StructuredRequest => ({
  capability: 'room_analysis',
  model_id: 'fake-vision-1',
  prompt_version: 'p1',
  system: 'sys',
  user_text: 'hello',
  images: [img],
  schema: {},
  max_output_tokens: 500,
  ...over,
});

describe('fake adapter (MB-8 T05)', () => {
  beforeEach(() => resetFakeFailures());
  const fake = new FakeAdapter();

  it('is deterministic and costs nothing', async () => {
    const a = await fake.analyseImage(req());
    const b = await fake.analyseImage(req());
    expect(a.output).toEqual(b.output);
    expect(a.provider).toBe('fake');
    expect(fake.estimate('analyseImage', req())).toEqual({
      paise: 0,
      basis: 'fake adapter: no provider price',
    });
  });

  it('injects each failure kind and stops after fail_times', async () => {
    for (const [fail, kind] of [
      ['429', 'rate_limited'],
      ['5xx', 'unavailable'],
      ['timeout', 'timeout'],
      ['policy', 'policy'],
      ['malformed', 'malformed'],
      ['oversize', 'oversize'],
    ] as const) {
      await expect(fake.generateText(req({ test: { fail } }))).rejects.toMatchObject({ kind });
    }
    const once = req({ user_text: 'once', test: { fail: '5xx', fail_times: 1 } });
    await expect(fake.generateText(once)).rejects.toBeInstanceOf(AiProviderError);
    await expect(fake.generateText(once)).resolves.toMatchObject({ provider: 'fake' });
  });

  it('refuses any request carrying tools (no function calling, 21/10 section 18)', async () => {
    await expect(
      fake.generateText({ ...req(), tools: [{ name: 'x' }] } as never),
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('returns one PNG per concept', async () => {
    const r = await fake.editImage({
      capability: 'room_redesign',
      model_id: 'fake-image-1',
      prompt_version: 'p1',
      instruction: 'warm',
      images: [{ ...img, role: 'room' as const }],
      concepts: 3,
    });
    expect(r.concepts).toHaveLength(3);
    expect(Buffer.from(r.concepts[0]!.bytes.slice(1, 4)).toString()).toBe('PNG');
    expect(r.usage.images_out).toBe(3);
  });
});

describe('http safety layer (MB-8 T06)', () => {
  const safety: ProviderSafety = {
    baseUrls: ['https://api.example.test/', 'http://127.0.0.1:9999/'],
    followRedirects: false,
    maxResponseBytes: 10,
    timeoutMs: 50,
    allowLoopbackHttp: true,
    redaction: 'ids_tokens_cost_latency_only',
  };
  const respond =
    (status: number, body = 'ok', headers: Record<string, string> = {}) =>
    () =>
      Promise.resolve(new Response(status === 204 ? null : body, { status, headers }));

  it('refuses a URL outside the allowlist and plain HTTP off loopback', () => {
    expect(() => checkUrl('https://evil.test/x', safety)).toThrow(/url_not_allowlisted/);
    expect(() =>
      checkUrl('http://api.example.test/x', { ...safety, baseUrls: ['http://api.example.test/'] }),
    ).toThrow(/plain_http_not_allowed/);
    expect(checkUrl('http://127.0.0.1:9999/v1', safety).hostname).toBe('127.0.0.1');
  });

  it('refuses redirects, caps the body, maps 429 and 5xx, and times out', async () => {
    await expect(
      safeFetch('https://api.example.test/a', {}, safety, respond(302)),
    ).rejects.toMatchObject({ kind: 'refused' });
    await expect(
      safeFetch('https://api.example.test/a', {}, safety, respond(200, 'x'.repeat(50))),
    ).rejects.toMatchObject({ kind: 'oversize' });
    await expect(
      safeFetch('https://api.example.test/a', {}, safety, respond(429)),
    ).rejects.toMatchObject({ kind: 'rate_limited' });
    await expect(
      safeFetch('https://api.example.test/a', {}, safety, respond(503)),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    const slow = (_u: string, init: RequestInit) =>
      new Promise<Response>((_r, reject) =>
        init.signal!.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    await expect(safeFetch('https://api.example.test/a', {}, safety, slow)).rejects.toMatchObject({
      kind: 'timeout',
    });
    const ok = await safeFetch('https://api.example.test/a', {}, safety, respond(200, 'fine'));
    expect(Buffer.from(ok.body).toString()).toBe('fine');
  });
});

describe('registry (MB-8 T06)', () => {
  const routes = {
    room_analysis: { primary: 'fake', fallback: 'other', model_id: 'm', region: 'local' },
  };
  it('resolves enabled adapters only and records the region rule', () => {
    const reg = new AiRegistry([new FakeAdapter()]);
    const r = reg.resolve('room_analysis', routes, { fake: { enabled: true } });
    expect(r.primary.name).toBe('fake');
    expect(r.fallback).toBeUndefined();
    expect(() => reg.resolve('room_analysis', routes, { fake: { enabled: false } })).toThrow(
      /no_adapter/,
    );
    expect(() => reg.resolve('moodboard', routes, { fake: { enabled: true } })).toThrow(/no_route/);
    expect(dataLeavesIndia('asia-south1')).toBe(false);
    expect(dataLeavesIndia('global')).toBe(true);
  });
});

describe('validate (MB-8 T07)', () => {
  const schema = {
    type: 'object' as const,
    required: ['room_type'],
    additionalProperties: false,
    properties: {
      room_type: { type: 'string' as const, enum: ['living', 'kitchen'] },
      notes: { type: 'array' as const, maxItems: 2, items: { type: 'string' as const } },
    },
  };

  it('enforces the schema subset', () => {
    expect(checkSchema({ room_type: 'living' }, schema)).toEqual([]);
    expect(checkSchema({ room_type: 'garage' }, schema)[0]!.rule).toBe('enum');
    expect(checkSchema({}, schema)[0]!.rule).toBe('required');
    expect(checkSchema({ room_type: 'living', extra: 1 }, schema)[0]!.rule).toBe('additional');
    expect(checkSchema({ room_type: 'living', notes: ['a', 'b', 'c'] }, schema)[0]!.rule).toBe(
      'max_items',
    );
  });

  it('rejects injected figures, units, rankings, guarantees, links, phones and staff voice', () => {
    const bad = [
      'This costs ₹45,000',
      'Rs 1200 per sq ft',
      'About 2 lakh for the kitchen',
      'The wall is 12 feet long',
      'A 240 cm sofa',
      'Use the best carpenter in Gurugram',
      'We guarantee the finish',
      'See https://example.com',
      'Call 98765 43210',
      'Email a@b.co',
      'As the Tatva team, we recommend',
      'The price of cane is 90',
      'Keep the budget near 3 for this room',
    ];
    for (const text of bad) expect(checkBusinessRules({ text }).length, text).toBeGreaterThan(0);
    expect(checkBusinessRules({ text: 'Soft neutrals with oak and cane, two armchairs' })).toEqual(
      [],
    );
  });

  it('maps empty output to EMPTY_OUTPUT and rule breaks to VALIDATION_REMOVED_CONTENT', () => {
    expect(validateOutput(null, {})).toMatchObject({ ok: false, error_code: 'EMPTY_OUTPUT' });
    expect(validateOutput({ room_type: 'garage' }, schema)).toMatchObject({
      ok: false,
      error_code: 'EMPTY_OUTPUT',
    });
    expect(validateOutput({ room_type: 'living', notes: ['₹500 only'] }, schema)).toMatchObject({
      ok: false,
      error_code: 'VALIDATION_REMOVED_CONTENT',
    });
    expect(validateOutput({ room_type: 'living' }, schema)).toEqual({
      ok: true,
      output: { room_type: 'living' },
    });
  });
});

describe('pii strip (MB-8 T07)', () => {
  it('removes Indian phone formats and emails, keeps short numbers', () => {
    for (const phone of [
      '+91 98765 43210',
      '9876543210',
      '098765-43210',
      '+919876543210',
      '0124 4567890',
      '(0124) 456 7890',
    ]) {
      expect(stripPii(`call me on ${phone} please`).text, phone).toBe(
        `call me on ${REDACTED_PHONE} please`,
      );
    }
    expect(stripPii('write to priya.m@example.in now').text).toBe(`write to ${REDACTED_EMAIL} now`);
    expect(stripPii('a 3 bedroom flat, 2 sofas').text).toBe('a 3 bedroom flat, 2 sofas');
    expect(stripPiiDeep({ a: ['9876543210'], b: { c: 'x@y.com' }, n: 4 })).toEqual({
      a: [REDACTED_PHONE],
      b: { c: REDACTED_EMAIL },
      n: 4,
    });
  });

  it('keeps a whole UUID value as an id but still strips a phone inside other text (TB-3)', () => {
    const id = '082625a6-9669-415b-b084-5e7a4bc808ff';
    expect(stripPiiDeep({ brief_run_id: id, ids: [id] })).toEqual({ brief_run_id: id, ids: [id] });
    expect(stripPiiDeep({ note: `${id} call 98765 43210` }).note).toContain(REDACTED_PHONE);
  });

  it('keeps a hex nonce or hash with a digit run, still strips digits-only and typed numbers (RR-1)', () => {
    // The staging nonce shape that failed runs 61999e92 and d2c0e26f: 8 digits in a row inside hex.
    const nonce = '9b1ca69aee2a8bd19454170b59ba8b80dfe56425ea835f46e0559fa7c2c3a806';
    const dashless = '082625a69669415bb0845e7a4bc808ff';
    const out = stripPiiDeep({ nonce, controls: { nonce }, list: [dashless] });
    expect(out).toEqual({ nonce, controls: { nonce }, list: [dashless] });
    expect(out.nonce).toHaveLength(64);
    // A phone number alone, or inside text next to a hash, is still removed.
    expect(stripPiiDeep({ phone: '9876543210' }).phone).toBe(REDACTED_PHONE);
    expect(stripPiiDeep({ phone: '98765432101234567' }).phone).toBe(REDACTED_PHONE);
    expect(stripPiiDeep({ note: `${nonce} call 98765 43210` }).note).toContain(REDACTED_PHONE);
  });
});

describe('redact (MB-8 T20)', () => {
  it('keeps ids, tokens, cost and latency only', () => {
    const out = redactForLog({
      run_id: 'r1',
      capability: 'room_analysis',
      tokens_in: 10,
      cost_paise: 0,
      prompt: 'my address is 12 Park Lane',
      user_text: 'secret',
      image: 'data:image/png;base64,AAAA',
      provider_payload: { raw: 1 },
      model_id: 'https://leak.example/x',
    });
    expect(out).toEqual({
      run_id: 'r1',
      capability: 'room_analysis',
      tokens_in: 10,
      cost_paise: 0,
    });
  });
});
