import { ProviderFeatures } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FakeAdapter } from './fake';
import {
  ADAPTER_FEATURES,
  adapterAllowedFor,
  aiAdapterNames,
  aiAdapters,
  assertFakeAllowed,
  createAiRegistry,
  REAL_ADAPTERS,
} from './adapters';
import { PHOTO_CAPABILITIES } from './registry';

describe('fake output guard (D-EC-02, EC-003)', () => {
  it('registers the fake adapter only in local and test', () => {
    expect(aiAdapters('local').map((a) => a.name)).toEqual(['fake']);
    expect(aiAdapters('test').map((a) => a.name)).toEqual(['fake']);
    expect(aiAdapters('staging')).toEqual([]);
    expect(aiAdapters('production')).toEqual([]);
    expect(aiAdapterNames('staging')).toEqual([]);
    expect(createAiRegistry('staging').names()).toEqual([]);
    expect(createAiRegistry('test').names()).toEqual(['fake']);
  });

  it('refuses a registry with the fake adapter on staging and production', () => {
    for (const env of ['staging', 'production'] as const) {
      expect(() => assertFakeAllowed(env)).toThrow(/refused on/);
      expect(() => createAiRegistry(env, {}, [new FakeAdapter()])).toThrow(/D-EC-02/);
    }
  });

  it('a route naming the fake answers no_adapter on staging, never a result', () => {
    const reg = createAiRegistry('staging');
    expect(() =>
      reg.resolve(
        'room_analysis',
        { room_analysis: { primary: 'fake', model_id: 'fake-1', region: 'local' } },
        { fake: { enabled: true } },
      ),
    ).toThrow(/no_adapter/);
  });
});

// ARD 03B ----------------------------------------------------------------------------------------

const ALL_KEYS = {
  ANTHROPIC_API_KEY: 'k-a',
  GEMINI_API_KEY: 'k-g',
  OPENAI_API_KEY: 'k-o',
  FAL_KEY: 'k-f',
} as const;

describe('ARD 03B registration and features', () => {
  it('registers each real adapter only with its own key; none on staging without keys', () => {
    expect(aiAdapterNames('staging', {})).toEqual([]);
    expect(aiAdapterNames('staging', { ANTHROPIC_API_KEY: 'k' })).toEqual(['anthropic']);
    expect(aiAdapterNames('staging', { GEMINI_API_KEY: 'k' })).toEqual(['gemini']);
    expect(aiAdapterNames('staging', { OPENAI_API_KEY: 'k' })).toEqual(['openai-image']);
    expect(aiAdapterNames('staging', { FAL_KEY: 'k' })).toEqual(['fal']);
    expect(aiAdapterNames('staging', ALL_KEYS)).toEqual([
      'anthropic',
      'gemini',
      'openai-image',
      'fal',
    ]);
    expect(aiAdapters('staging', ALL_KEYS).map((a) => a.name)).toEqual(
      aiAdapterNames('staging', ALL_KEYS),
    );
    expect(aiAdapterNames('staging', ALL_KEYS)).not.toContain('fake');
    expect(aiAdapterNames('production', ALL_KEYS)).not.toContain('fake');
    expect(REAL_ADAPTERS).toEqual(['anthropic', 'gemini', 'openai-image', 'fal']);
  });

  it('every adapter publishes a valid features descriptor matching ADAPTER_FEATURES', () => {
    const adapters = aiAdapters('test', ALL_KEYS);
    expect(adapters.map((a) => a.name)).toEqual([
      'fake',
      'anthropic',
      'gemini',
      'openai-image',
      'fal',
    ]);
    for (const a of adapters) {
      const f = ProviderFeatures.parse(a.features);
      expect(f).toEqual(ADAPTER_FEATURES[a.name]);
      expect(f.terms_read).toBe('2026-11-23');
      if (f.ops.includes('segment')) expect(typeof a.segment).toBe('function');
    }
    expect(ADAPTER_FEATURES.fal!.trains_on_inputs).toBe(true);
    for (const n of ['fake', 'anthropic', 'gemini', 'openai-image'])
      expect(ADAPTER_FEATURES[n]!.trains_on_inputs).toBe(false);
  });

  it('the registry never resolves an adapter that may train on inputs for photo capabilities', () => {
    const reg = createAiRegistry('test', { FAL_KEY: 'k' });
    const providers = { fal: { enabled: true }, fake: { enabled: true } };
    for (const cap of PHOTO_CAPABILITIES) {
      expect(() =>
        reg.resolve(
          cap,
          { [cap]: { primary: 'fal', model_id: 'fal-ai/sam-3/image', region: 'global' } },
          providers,
        ),
      ).toThrow(/no_adapter/);
      expect(adapterAllowedFor('fal', cap)).toBe(false);
      expect(adapterAllowedFor('fake', cap)).toBe(true);
    }
    // The fallback is dropped the same way.
    const r = reg.resolve(
      'room_segment',
      {
        room_segment: { primary: 'fake', fallback: 'fal', model_id: 'fake-seg-1', region: 'local' },
      },
      providers,
    );
    expect(r.fallback).toBeUndefined();
    // A capability that sends no member photo may still use it (none today; text routes).
    expect(adapterAllowedFor('fal', 'design_brief')).toBe(true);
  });

  it('resolves the fallback with its own model id, or the primary model when none is set', () => {
    const reg = createAiRegistry('test', { GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'k' });
    const providers = { gemini: { enabled: true }, 'openai-image': { enabled: true } };
    const r = reg.resolve(
      'room_redesign',
      {
        room_redesign: {
          primary: 'gemini',
          fallback: 'openai-image',
          model_id: 'gemini-nano-banana-2.1',
          fallback_model_id: 'gpt-image-2',
          region: 'global',
        },
      },
      providers,
    );
    expect(r.primary.name).toBe('gemini');
    expect(r.fallback!.name).toBe('openai-image');
    expect(r.fallbackModelId).toBe('gpt-image-2');
    const old = reg.resolve(
      'room_redesign',
      {
        room_redesign: {
          primary: 'gemini',
          fallback: 'openai-image',
          model_id: 'm',
          region: 'global',
        },
      },
      providers,
    );
    expect(old.fallbackModelId).toBe('m');
  });
});
