import { describe, expect, it } from 'vitest';
import { webEnv, webFlagOn } from './web-features';

describe('web feature switches (EC-003, D-EC-01)', () => {
  it('unset takes the registry default: on in local and staging, off in production', () => {
    expect(webFlagOn('plan_generation', { APP_ENV: 'local' })).toBe(true);
    expect(webFlagOn('plan_generation', { APP_ENV: 'staging' })).toBe(true);
    expect(webFlagOn('plan_generation', { APP_ENV: 'production' })).toBe(false);
    expect(webFlagOn('plan_generation', {})).toBe(false);
    expect(webFlagOn('plan_generator_v2', { APP_ENV: 'staging' })).toBe(true);
  });

  it('the variable overrides per environment, and v2 needs Plan Studio', () => {
    expect(webFlagOn('plan_generation', { APP_ENV: 'production', PLAN_STUDIO: 'on' })).toBe(true);
    expect(webFlagOn('plan_generation', { APP_ENV: 'staging', PLAN_STUDIO: 'off' })).toBe(false);
    expect(
      webFlagOn('plan_generator_v2', {
        APP_ENV: 'staging',
        PLAN_STUDIO: 'off',
        PLAN_GENERATOR_V2: 'on',
      }),
    ).toBe(false);
  });

  it('reads unknown environments as production', () => {
    expect(webEnv('development')).toBe('local');
    expect(webEnv('preview')).toBe('production');
    expect(webEnv(undefined)).toBe('production');
  });
});
