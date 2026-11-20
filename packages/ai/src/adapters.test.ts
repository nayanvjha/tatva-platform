import { describe, expect, it } from 'vitest';
import { FakeAdapter } from './fake';
import { aiAdapterNames, aiAdapters, assertFakeAllowed, createAiRegistry } from './adapters';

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
