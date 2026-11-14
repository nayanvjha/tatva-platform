import { describe, expect, it, vi } from 'vitest';
import { planGeneratorDefault } from './engine-default';

describe('planGeneratorDefault (BF-046, D-BF-0460)', () => {
  const cases: [string | undefined, string, 'v1' | 'v2'][] = [
    ['on', 'local', 'v2'],
    ['on', 'staging', 'v2'],
    ['off', 'local', 'v1'],
    ['off', 'staging', 'v1'],
    [undefined, 'local', 'v2'],
    [undefined, 'staging', 'v1'],
  ];
  it.each(cases)('PLAN_GENERATOR_V2=%s with APP_ENV=%s gives %s', (flag, appEnv, want) => {
    const warn = vi.fn();
    expect(planGeneratorDefault({ PLAN_GENERATOR_V2: flag, APP_ENV: appEnv }, warn)).toBe(want);
    expect(warn).not.toHaveBeenCalled();
  });

  it('staging with the switch unset stays on v1 (SD-15)', () => {
    expect(planGeneratorDefault({ APP_ENV: 'staging' }, () => {})).toBe('v1');
    expect(planGeneratorDefault({ APP_ENV: 'production' }, () => {})).toBe('v1');
  });

  it('development and test default to v2; no APP_ENV defaults to v1', () => {
    expect(planGeneratorDefault({ APP_ENV: 'development' }, () => {})).toBe('v2');
    expect(planGeneratorDefault({ APP_ENV: 'test' }, () => {})).toBe('v2');
    expect(planGeneratorDefault({}, () => {})).toBe('v1');
  });

  it('an unknown value behaves as unset and warns once', () => {
    const warn = vi.fn();
    expect(planGeneratorDefault({ PLAN_GENERATOR_V2: 'yes', APP_ENV: 'local' }, warn)).toBe('v2');
    expect(planGeneratorDefault({ PLAN_GENERATOR_V2: 'yes', APP_ENV: 'staging' }, warn)).toBe('v1');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]?.[0]).not.toContain('yes');
  });
});

describe('planGeneratorDefault default warning (BF-046, section 14)', () => {
  it('logs one server warning for an unknown value, however many requests read it', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    planGeneratorDefault({ PLAN_GENERATOR_V2: 'yes', APP_ENV: 'local' });
    planGeneratorDefault({ PLAN_GENERATOR_V2: 'yes', APP_ENV: 'local' });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
