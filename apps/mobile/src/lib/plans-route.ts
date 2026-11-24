/**
 * G-03 task 3 (38 Phase 2 site-visit gate): what the `plans` route group does for one visit.
 * The home plan viewer needs `plan_app_viewer`; a professional's site visit (`plans/visit/[id]`,
 * opened from notice NTF-82) does not, since the visit is the professional's job and its API
 * reads do not depend on the viewer switch. Both still need a signed-in member.
 */
export type PlansRouteDecision = 'wait' | 'home' | 'show';

export function isSiteVisitRoute(segments: readonly string[]): boolean {
  const i = segments.indexOf('plans');
  return i !== -1 && segments[i + 1] === 'visit';
}

export function plansRouteDecision(input: {
  auth: 'loading' | 'signed_in' | 'signed_out';
  /** `plan_app_viewer`, or null while `GET /app/features` has not answered. */
  viewerEnabled: boolean | null;
  segments: readonly string[];
}): PlansRouteDecision {
  if (input.auth === 'loading') return 'wait';
  if (input.auth !== 'signed_in') return 'home';
  if (isSiteVisitRoute(input.segments)) return 'show';
  if (input.viewerEnabled === null) return 'wait';
  return input.viewerEnabled ? 'show' : 'home';
}
