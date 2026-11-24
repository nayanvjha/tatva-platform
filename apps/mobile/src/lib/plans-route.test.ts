import { isSiteVisitRoute, plansRouteDecision } from './plans-route';

/** G-03 task 3: the `plans` route group's decision, as a pure function. */
describe('plansRouteDecision (G-03, NTF-82 site visit)', () => {
  const visit = ['plans', 'visit', '[visitId]'];
  const viewer = ['plans', '[id]'];

  it('opens the site visit with plan_app_viewer off for a signed-in member', () => {
    expect(plansRouteDecision({ auth: 'signed_in', viewerEnabled: false, segments: visit })).toBe(
      'show',
    );
    // Does not wait for the flags to load either.
    expect(plansRouteDecision({ auth: 'signed_in', viewerEnabled: null, segments: visit })).toBe(
      'show',
    );
  });

  it('keeps the auth check for the site visit', () => {
    expect(plansRouteDecision({ auth: 'signed_out', viewerEnabled: true, segments: visit })).toBe(
      'home',
    );
    expect(plansRouteDecision({ auth: 'loading', viewerEnabled: true, segments: visit })).toBe(
      'wait',
    );
  });

  it('keeps the viewer behind plan_app_viewer', () => {
    expect(plansRouteDecision({ auth: 'signed_in', viewerEnabled: false, segments: viewer })).toBe(
      'home',
    );
    expect(plansRouteDecision({ auth: 'signed_in', viewerEnabled: null, segments: viewer })).toBe(
      'wait',
    );
    expect(plansRouteDecision({ auth: 'signed_in', viewerEnabled: true, segments: viewer })).toBe(
      'show',
    );
  });

  it('recognises only plans/visit as the site visit', () => {
    expect(isSiteVisitRoute(visit)).toBe(true);
    expect(isSiteVisitRoute(['plans', 'project', '[id]'])).toBe(false);
    expect(isSiteVisitRoute(['(tabs)', 'visit'])).toBe(false);
  });
});
