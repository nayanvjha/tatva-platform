import type { ResolvedRoute } from '@tatva/ai';
import { AiProviderError, type AiProvider, type StructuredRequest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CapabilityOutputInvalid, callCapability, estimateCall, spentOf } from './call-capability';

/**
 * W0.05 Part B: the rules of the one Tatva AI call path, on stub adapters (no provider, no cost).
 * The usage row and the envelope reserve against a real database are in
 * `test/call-capability.e2e.test.ts`.
 */

type Step = { fail: AiProviderError['kind'] } | { output: unknown } | { hang: true };

function adapter(name: string, steps: Step[], paise = 7) {
  const seen: StructuredRequest[] = [];
  const a = {
    name,
    seen,
    async generateText(req: StructuredRequest) {
      seen.push(req);
      const step = steps.shift() ?? { output: { ok: true } };
      if ('fail' in step) throw new AiProviderError(step.fail, `stub_${step.fail}`);
      if ('hang' in step) return new Promise<never>(() => undefined);
      return {
        output: step.output,
        usage: { tokens_in: 10, tokens_out: 5, images_out: 0 },
        provider: name,
        model_id: req.model_id,
        region: 'local',
        latency_ms: 1,
      };
    },
    analyseImage(req: StructuredRequest) {
      return a.generateText(req);
    },
    estimate: () => ({ paise, basis: 'stub' }),
  };
  return a;
}

const REQ: StructuredRequest = {
  capability: 'design_turn',
  model_id: 'ignored',
  prompt_version: 'p1',
  system: 's',
  user_text: 'u',
  images: [],
  schema: {},
  max_output_tokens: 100,
};

function route(primary: ReturnType<typeof adapter>, fallback?: ReturnType<typeof adapter>) {
  return {
    primary: primary as unknown as AiProvider,
    ...(fallback ? { fallback: fallback as unknown as AiProvider } : {}),
    modelId: 'primary-model',
    ...(fallback ? { fallbackModelId: 'fallback-model' } : {}),
    region: 'local',
  } satisfies ResolvedRoute;
}

const Answer = z.object({ ok: z.literal(true) }).strict();
const noSleep = () => Promise.resolve();
const base = {
  op: 'generateText' as const,
  req: REQ,
  timeoutMs: 1_000,
  timeoutMessage: 'test_timeout',
  sleep: noSleep,
};

describe('callCapability (W0.05)', () => {
  it('makes one call on success, with the primary model and no answered_model', async () => {
    const p = adapter('p', [{ output: { ok: true } }]);
    const f = adapter('f', []);
    const res = await callCapability({
      ...base,
      resolved: route(p, f),
      validate: (o) => Answer.parse(o),
    });
    expect(res.output).toEqual({ ok: true });
    expect(res.calls).toBe(1);
    expect(res.answered_model).toBeNull();
    expect(res.provider).toBe('p');
    expect(p.seen[0]!.model_id).toBe('primary-model');
    expect(f.seen).toHaveLength(0);
    expect(res.cost_paise).toBe(7);
  });

  it('retries once on unavailable, then falls back; answered_model names the fallback model', async () => {
    const p = adapter('p', [{ fail: 'unavailable' }, { fail: 'rate_limited' }]);
    const f = adapter('f', [{ output: { ok: true } }], 3);
    const res = await callCapability({
      ...base,
      resolved: route(p, f),
      validate: (o) => Answer.parse(o),
    });
    expect(p.seen).toHaveLength(2);
    expect(f.seen).toHaveLength(1);
    expect(f.seen[0]!.model_id).toBe('fallback-model');
    expect(res.answered_model).toBe('fallback-model');
    expect(res.provider).toBe('f');
    expect(res.cost_paise).toBe(3);
    expect(res.calls).toBe(3);
  });

  it('a retry that succeeds on the primary stays on the primary', async () => {
    const p = adapter('p', [{ fail: '429' as never }, { output: { ok: true } }]);
    // An unknown kind is not retried: the call ends with it.
    await expect(callCapability({ ...base, resolved: route(p) })).rejects.toThrow('stub_429');
    const q = adapter('q', [{ fail: 'rate_limited' }, { output: { ok: true } }]);
    const res = await callCapability({ ...base, resolved: route(q) });
    expect(res.answered_model).toBeNull();
    expect(q.seen).toHaveLength(2);
  });

  it('a timeout goes straight to the fallback (one timeout per route)', async () => {
    const p = adapter('p', [{ hang: true }]);
    const f = adapter('f', [{ output: { ok: true } }]);
    const res = await callCapability({
      ...base,
      timeoutMs: 20,
      resolved: route(p, f),
      validate: (o) => Answer.parse(o),
    });
    expect(p.seen).toHaveLength(1);
    expect(res.answered_model).toBe('fallback-model');
  });

  it('an answer that fails its contract is a failed attempt: the fallback answers', async () => {
    const p = adapter('p', [{ output: { ok: 'no' } }]);
    const f = adapter('f', [{ output: { ok: true } }]);
    const res = await callCapability({
      ...base,
      resolved: route(p, f),
      validate: (o) => Answer.parse(o),
    });
    expect(p.seen).toHaveLength(1);
    expect(res.output).toEqual({ ok: true });
    expect(res.answered_model).toBe('fallback-model');
  });

  it('fails on every route: CapabilityOutputInvalid with the last answer, never a partial pass (AC-07)', async () => {
    const p = adapter('p', [{ output: { ok: 'no' } }]);
    const f = adapter('f', [{ output: { extra: 1 } }]);
    const err = await callCapability({
      ...base,
      resolved: route(p, f),
      validate: (o) => Answer.parse(o),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CapabilityOutputInvalid);
    expect(err).toBeInstanceOf(AiProviderError);
    expect((err as CapabilityOutputInvalid).kind).toBe('malformed');
    expect((err as CapabilityOutputInvalid).output).toEqual({ extra: 1 });
    expect((err as CapabilityOutputInvalid).answer.provider).toBe('f');
  });

  it('a policy refusal ends the call at once: no retry, no fallback', async () => {
    const p = adapter('p', [{ fail: 'policy' }]);
    const f = adapter('f', [{ output: { ok: true } }]);
    const err = await callCapability({ ...base, resolved: route(p, f) }).catch((e: unknown) => e);
    expect((err as AiProviderError).kind).toBe('policy');
    expect(p.seen).toHaveLength(1);
    expect(f.seen).toHaveLength(0);
  });

  it('every route unavailable: rethrows the last provider error so each path keeps its code', async () => {
    const p = adapter('p', [{ fail: 'unavailable' }, { fail: 'unavailable' }]);
    const f = adapter('f', [{ fail: 'timeout' }]);
    const err = await callCapability({ ...base, resolved: route(p, f) }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiProviderError);
    expect((err as AiProviderError).kind).toBe('timeout');
    expect(f.seen).toHaveLength(1);
  });

  it('a non-provider error (a bug) is never swallowed or retried', async () => {
    const p = {
      ...adapter('p', []),
      generateText: () => Promise.reject(new TypeError('boom')),
    };
    await expect(callCapability({ ...base, resolved: route(p) })).rejects.toThrow('boom');
  });

  describe('cost of billed attempts (PR #26 review)', () => {
    it('counts a timed-out and a malformed attempt with the answer that followed', async () => {
      const p = adapter('p', [{ hang: true }], 5);
      const f = adapter('f', [{ output: { ok: true } }], 3);
      const res = await callCapability({ ...base, timeoutMs: 20, resolved: route(p, f) });
      expect(res.cost_paise).toBe(8);
      const q = adapter('q', [{ output: { ok: 'no' } }], 5);
      const g = adapter('g', [{ output: { ok: true } }], 3);
      const res2 = await callCapability({
        ...base,
        resolved: route(q, g),
        validate: (o) => Answer.parse(o),
      });
      expect(res2.cost_paise).toBe(8);
    });

    it('does not charge an attempt refused before any work (rate limit, outage)', async () => {
      const p = adapter('p', [{ fail: 'rate_limited' }, { fail: 'unavailable' }], 5);
      const f = adapter('f', [{ output: { ok: true } }], 3);
      const res = await callCapability({ ...base, resolved: route(p, f) });
      expect(res.cost_paise).toBe(3);
    });

    it('a call that fails everywhere carries what its billed attempts cost', async () => {
      const p = adapter('p', [{ fail: 'malformed' }], 5);
      const f = adapter('f', [{ fail: 'timeout' }], 3);
      const err = await callCapability({ ...base, resolved: route(p, f) }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AiProviderError);
      expect(spentOf(err)).toBe(8);
      const q = adapter('q', [{ output: { ok: 'no' } }], 5);
      const g = adapter('g', [{ output: { ok: 'no' } }], 3);
      const bad = await callCapability({
        ...base,
        resolved: route(q, g),
        validate: (o) => Answer.parse(o),
      }).catch((e: unknown) => e);
      expect(bad).toBeInstanceOf(CapabilityOutputInvalid);
      expect((bad as CapabilityOutputInvalid).answer.cost_paise).toBe(8);
      const none = await callCapability({
        ...base,
        resolved: route(adapter('u', [{ fail: 'unavailable' }, { fail: 'unavailable' }])),
      }).catch((e: unknown) => e);
      expect(spentOf(none)).toBe(0);
    });
  });

  it('the reserve estimate prices the primary route with its model', () => {
    const p = adapter('p', [], 11);
    expect(estimateCall(route(p), 'generateText', REQ)).toBe(11);
  });

  it('analyseImage calls the image operation', async () => {
    const p = adapter('p', [{ output: { ok: true } }]);
    const res = await callCapability({ ...base, op: 'analyseImage', resolved: route(p) });
    expect(res.raw).toEqual({ ok: true });
  });
});
