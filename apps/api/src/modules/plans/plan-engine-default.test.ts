import { describe, expect, it } from 'vitest';
import { planEngineDefault } from './plan-engine-default';

describe('planEngineDefault (BF-046, D-BF-0463)', () => {
  it('the setting on gives v2 in every environment', () => {
    for (const env of ['local', 'test', 'staging', 'production'])
      expect(planEngineDefault(true, env)).toBe('v2');
  });
  it('the setting off gives v2 on local and test, v1 on staging and production', () => {
    expect(planEngineDefault(false, 'local')).toBe('v2');
    expect(planEngineDefault(false, 'test')).toBe('v2');
    expect(planEngineDefault(false, 'staging')).toBe('v1');
    expect(planEngineDefault(false, 'production')).toBe('v1');
  });
});
