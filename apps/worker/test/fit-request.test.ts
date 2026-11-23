import { ADAPTER_FEATURES, FAKE_FEATURES } from '@tatva/ai';
import { AiProviderError, type ImageEditRequest, type ProviderFeatures } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FitRefusal, fitImageRequest, nearestAspect } from '../src/ai/fit-request';
import { mapError, RunFailure, SETUP_REFUSALS } from '../src/ai/run';

/** ARD 03B (E2, E3): every row of the refuse-or-degrade table, and the error mapping. No database. */

const img = (role: ImageEditRequest['images'][number]['role'], n = 1) => ({
  file_id: `00000000-0000-4000-8000-00000000000${n}`,
  url: `https://storage.test/${n}`,
  mime: 'image/png' as const,
  width: 1600,
  height: 900,
  sha256: 'e'.repeat(64),
  role,
});

const req: ImageEditRequest = {
  capability: 'room_redesign',
  model_id: 'm',
  prompt_version: 'p1',
  instruction: 'Warm modern',
  images: [img('room')],
  concepts: 4,
};

const gemini = ADAPTER_FEATURES.gemini!;
const openai = ADAPTER_FEATURES['openai-image']!;
const fal = ADAPTER_FEATURES.fal!;
const mask = { ...img('room'), role: undefined } as unknown as ImageEditRequest['mask'];

describe('fitImageRequest (every E2 row)', () => {
  it('mask with mask = none: dropped, note mask_described', () => {
    const { req: out, notes } = fitImageRequest({ ...req, mask }, gemini);
    expect(out.mask).toBeUndefined();
    expect(notes).toEqual(['mask_described']);
  });

  it('mask with mask = guidance: sent, note mask_guidance; exact: sent with no note', () => {
    const g = fitImageRequest({ ...req, mask }, openai);
    expect(g.req.mask).toBeDefined();
    expect(g.notes).toEqual(['mask_guidance']);
    const e = fitImageRequest({ ...req, mask }, FAKE_FEATURES);
    expect(e.req.mask).toBeDefined();
    expect(e.notes).toEqual([]);
  });

  it('seed with seed = false: dropped, note seed_unsupported; kept where supported', () => {
    const { req: out, notes } = fitImageRequest({ ...req, seed: 7 }, gemini);
    expect(out.seed).toBeUndefined();
    expect(notes).toEqual(['seed_unsupported']);
    expect(fitImageRequest({ ...req, seed: 7 }, FAKE_FEATURES).req.seed).toBe(7);
  });

  it('more images than max_refs + 1: refused before calling as bad_request too_many_images', () => {
    const many = {
      ...req,
      images: [img('room'), ...[2, 3, 4, 5, 6].map((n) => img('reference_style', n))],
    };
    expect(() => fitImageRequest(many, openai)).toThrow(FitRefusal);
    try {
      fitImageRequest(many, openai);
    } catch (err) {
      expect(err).toMatchObject({ kind: 'bad_request', note: 'too_many_images' });
      expect(mapError(err).code).toBe('PROVIDER_BAD_REQUEST');
    }
    expect(() =>
      fitImageRequest({ ...many, images: many.images.slice(0, 5) }, openai),
    ).not.toThrow();
  });

  it('aspect not supported: nearest ratio, note aspect_degraded:<from>:<to>', () => {
    const { req: out, notes } = fitImageRequest({ ...req, output: { aspect: '16:9' } }, openai);
    expect(out.output!.aspect).toBe('3:2');
    expect(notes).toEqual(['aspect_degraded:16:9:3:2']);
    const auto = fitImageRequest({ ...req, output: { aspect: 'auto' } }, openai);
    expect(auto.req.output!.aspect).toBe('3:2');
    expect(auto.notes).toEqual(['aspect_degraded:auto:3:2']);
    expect(fitImageRequest({ ...req, output: { aspect: '16:9' } }, gemini).notes).toEqual([]);
    expect(nearestAspect('9:16', ['1:1', '3:2', '2:3'], { width: 1, height: 1 })).toBe('2:3');
  });

  it('long_edge above max_long_edge: clamped, note long_edge_clamped:<to>', () => {
    const { req: out, notes } = fitImageRequest({ ...req, output: { long_edge: 4096 } }, gemini);
    expect(out.output!.long_edge).toBe(2048);
    expect(notes).toEqual(['long_edge_clamped:2048']);
    expect(fitImageRequest({ ...req, output: { long_edge: 2048 } }, openai).notes).toEqual([
      'long_edge_clamped:1536',
    ]);
  });

  it('options the adapter does not use: dropped, note option_ignored:<name>', () => {
    const opts = { quality: 'high', moderation: 'low' } as const;
    const g = fitImageRequest({ ...req, options: opts }, gemini);
    expect(g.req.options).toBeUndefined();
    expect(g.notes).toEqual(['option_ignored:quality', 'option_ignored:moderation']);
    const o = fitImageRequest({ ...req, options: opts }, openai);
    expect(o.req.options).toEqual(opts);
    expect(o.notes).toEqual([]);
  });

  it('concepts above n_per_call: unchanged, no note (the adapter loops)', () => {
    const { req: out, notes } = fitImageRequest(req, gemini);
    expect(out.concepts).toBe(4);
    expect(notes).toEqual([]);
  });

  it('member image to an adapter that may train on inputs: refused provider_terms (NO_ADAPTER)', () => {
    let caught: unknown;
    try {
      fitImageRequest(req, fal);
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({ kind: 'refused', note: 'provider_terms' });
    expect(mapError(caught).code).toBe('NO_ADAPTER');
    // Catalogue products only are not member images.
    const productsOnly = { ...req, images: [img('product')] };
    const trains: ProviderFeatures = { ...FAKE_FEATURES, trains_on_inputs: true };
    expect(() => fitImageRequest(productsOnly as ImageEditRequest, trains)).not.toThrow();
  });

  it('never changes a request without a note', () => {
    const all: ImageEditRequest = {
      ...req,
      mask,
      seed: 1,
      output: { aspect: '9:16', long_edge: 4096 },
      options: { quality: 'low', input_fidelity: 'high', moderation: 'auto' },
    };
    for (const f of [gemini, openai, FAKE_FEATURES]) {
      const { req: out, notes } = fitImageRequest(all, f);
      if (JSON.stringify(out) !== JSON.stringify(all)) expect(notes.length).toBeGreaterThan(0);
    }
  });
});

describe('mapError (E3, debt 6)', () => {
  const code = (kind: AiProviderError['kind'], message?: string) =>
    mapError(new AiProviderError(kind, message)).code;
  it('maps the new kinds and keeps NO_ADAPTER for setup refusals and 401/403 only', () => {
    expect(code('bad_request')).toBe('PROVIDER_BAD_REQUEST');
    expect(code('input_rejected')).toBe('INPUT_REJECTED');
    for (const m of SETUP_REFUSALS) expect(code('refused', m)).toBe('NO_ADAPTER');
    for (const m of [
      'provider_400',
      'provider_404',
      'redirect_refused',
      'url_not_allowlisted',
      'refused',
    ])
      expect(code('refused', m)).toBe('PROVIDER_BAD_REQUEST');
    expect(code('policy')).toBe('POLICY_BLOCKED');
    expect(code('unavailable', 'provider_402')).toBe('PROVIDER_UNAVAILABLE');
    expect(mapError(new RunFailure('TIMED_OUT')).code).toBe('TIMED_OUT');
  });
});
