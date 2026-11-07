import { describe, expect, it } from 'vitest';
import { planFixtureFromQuery } from './fixture';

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
});
