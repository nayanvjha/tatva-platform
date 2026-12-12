import { describe, expect, it } from 'vitest';
import { editor3dOn, webEnv, webFlagOn } from './web-features';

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

  it('AHS-P05.1: the web 3D editor is off by default everywhere and needs Plan Studio', () => {
    for (const APP_ENV of ['local', 'staging', 'production', 'test', undefined])
      expect(webFlagOn('editor_3d', { APP_ENV, PLAN_STUDIO: 'on' })).toBe(false);
    expect(webFlagOn('editor_3d', { APP_ENV: 'staging', EDITOR_3D: 'on' })).toBe(true);
    expect(webFlagOn('editor_3d', { APP_ENV: 'production', EDITOR_3D: 'on' })).toBe(false);
    expect(
      webFlagOn('editor_3d', { APP_ENV: 'production', PLAN_STUDIO: 'on', EDITOR_3D: 'on' }),
    ).toBe(true);
    expect(
      webFlagOn('editor_3d', { APP_ENV: 'staging', PLAN_STUDIO: 'off', EDITOR_3D: 'on' }),
    ).toBe(false);
  });

  it('reads unknown environments as production', () => {
    expect(webEnv('development')).toBe('local');
    expect(webEnv('preview')).toBe('production');
    expect(webEnv(undefined)).toBe('production');
  });
});

// AHS-P05.2: the stored `editor_3d` switch decides without a web redeploy; EDITOR_3D overrides.
describe('editor3dOn precedence (AHS-P05.2)', () => {
  const prod = { APP_ENV: 'production', PLAN_STUDIO: 'on' };
  it('follows the API state when EDITOR_3D is unset', () => {
    expect(editor3dOn('on', prod)).toBe(true);
    expect(editor3dOn('off', prod)).toBe(false);
    expect(editor3dOn('not_set_up', prod)).toBe(false);
  });
  it('reads an unreadable API as off', () => {
    expect(editor3dOn(null, prod)).toBe(false);
    expect(editor3dOn(undefined, { APP_ENV: 'staging' })).toBe(false);
  });
  it('lets EDITOR_3D on or off on this server win over the stored switch', () => {
    expect(editor3dOn('off', { ...prod, EDITOR_3D: 'on' })).toBe(true);
    expect(editor3dOn('on', { ...prod, EDITOR_3D: 'off' })).toBe(false);
    expect(editor3dOn('on', { ...prod, EDITOR_3D: 'maybe' })).toBe(true);
  });
  it('always needs Plan Studio on this server', () => {
    expect(editor3dOn('on', { APP_ENV: 'production' })).toBe(false);
    expect(editor3dOn('on', { APP_ENV: 'staging', PLAN_STUDIO: 'off', EDITOR_3D: 'on' })).toBe(
      false,
    );
    expect(editor3dOn('on', { APP_ENV: 'staging' })).toBe(true);
  });
});
