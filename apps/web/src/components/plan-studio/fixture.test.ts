import { describe, expect, it } from 'vitest';
import { fixturePlan, planFixtureFromQuery } from './fixture';

describe('performance test plan entry (DS-027)', () => {
  it('opens a test plan in local and test builds', () => {
    expect(planFixtureFromQuery('grid-400', { APP_ENV: 'test', PLAN_STUDIO: 'on' })).toBe(
      'grid-400',
    );
    expect(planFixtureFromQuery('grid-50', { APP_ENV: 'local', PLAN_STUDIO: 'on' })).toBe(
      'grid-50',
    );
    expect(planFixtureFromQuery('blank', { APP_ENV: 'test', PLAN_STUDIO: 'on' })).toBe('blank');
  });

  it('ignores ?fixture= in production and staging configuration', () => {
    expect(planFixtureFromQuery('grid-400', { APP_ENV: 'production', PLAN_STUDIO: 'on' })).toBe(
      null,
    );
    expect(planFixtureFromQuery('grid-400', { APP_ENV: 'staging', PLAN_STUDIO: 'on' })).toBe(null);
    expect(planFixtureFromQuery('grid-400', { PLAN_STUDIO: 'on' })).toBe(null);
    expect(planFixtureFromQuery('blank', { APP_ENV: 'production', PLAN_STUDIO: 'on' })).toBe(null);
  });

  it('ignores it when the studio is off or the name is unknown', () => {
    expect(planFixtureFromQuery('grid-400', { APP_ENV: 'test' })).toBe(null);
    expect(planFixtureFromQuery('grid-401', { APP_ENV: 'test', PLAN_STUDIO: 'on' })).toBe(null);
    expect(planFixtureFromQuery(['grid-50'], { APP_ENV: 'test', PLAN_STUDIO: 'on' })).toBe(null);
    expect(planFixtureFromQuery(undefined, { APP_ENV: 'test', PLAN_STUDIO: 'on' })).toBe(null);
  });

  // AHS-P05.2: the furnished plan for the 3D editor walk, in test builds only.
  it('opens the furnished plan with pieces and a modelled table', () => {
    expect(planFixtureFromQuery('furnished', { APP_ENV: 'test', PLAN_STUDIO: 'on' })).toBe(
      'furnished',
    );
    expect(planFixtureFromQuery('furnished', { APP_ENV: 'staging', PLAN_STUDIO: 'on' })).toBe(null);
    const p = fixturePlan('furnished');
    expect(p.furniture.map((f) => f.id)).toEqual(['table_1', 'sofa_1', 'lamp_1']);
    expect(p.furniture[0]!.part_spec!.parts.length).toBeGreaterThan(1);
  });
});
