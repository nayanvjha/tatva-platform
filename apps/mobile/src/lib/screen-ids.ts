import { useSegments } from 'expo-router';
import { useEffect } from 'react';
import { track } from './analytics';

/**
 * The canonical screen id of every route (ANALYTICS-005, MVP-D-040; P15 7.9 from the route table
 * in `phases/.p15-gap-tables.md` section 3). Keys are the route file under `app/` without the
 * extension and without a trailing `index`, as `useSegments` names it.
 *
 * - A screen id: the root hook records one `screen_viewed` when the route is entered.
 * - `'self'`: the id depends on what the screen shows, so the screen records it (Home by role,
 *   the Canvas tab by segment, Boards through MyBoards).
 * - `null`: a redirect with no screen of its own.
 *
 * Overlays without a route (A-07, A-08, A-22, H-33) are not screens here.
 */
export const ROUTE_SCREENS: Readonly<Record<string, string | null>> = {
  // SMC-16: the Discover view records H-30 itself, in its tab or inside Community.
  '(tabs)': 'self',
  '(tabs)/create': null,
  '(tabs)/community': 'self',
  '(tabs)/projects': 'self',
  '(tabs)/home': 'self',
  '(tabs)/canvas': 'self',
  '(tabs)/messages': 'M-01',
  '(tabs)/portfolio': 'P-13',
  '(tabs)/account': 'A-09',
  'account/blocked': 'A-09',
  'account/accessibility': 'A-09',
  // EC-003 EC-X-05 Help: no analytics screen id yet (the ScreenId list is a contract).
  'account/help': null,
  'account/delete': 'A-20',
  'account/details': 'A-09',
  'account/notifications': 'A-19',
  'account/privacy': 'A-18',
  // P2.6 portfolio consent (092-093): no analytics screen id yet (the ScreenId list is a contract).
  'account/portfolio-requests': null,
  'account/portfolio-requests/[id]': null,
  // TC-6a (D-TC-95): ST-05 Interests.
  'account/interests': 'ST-05',
  ai: 'AI-01',
  // P2.7 credits ledger (042-043): no analytics screen id yet (the ScreenId list is a contract).
  'ai/credits': null,
  'ai/history': 'AI-10',
  // The link for one AI design lands in AI-10 (A1, D-A1-26).
  'ai/designs/[id]': 'AI-10',
  // AI-01 (MVX) Redesign my room: no analytics screen id yet (the ScreenId list is a contract).
  'ai/designer': null,
  // TB2.4: the room photo and the reading of it.
  'ai/room-photo': 'AI-02',
  'ai/room/[id]': 'AI-03',
  'ai/brief/new': 'AI-05',
  'ai/brief/[id]': 'AI-05',
  'ai/moodboard/[id]': 'AI-06',
  // EC-009 EC-R-05..07 redesign: no analytics screen id yet (the ScreenId list is a contract).
  'ai/redesign/[id]': null,
  // AHS-P08.4 Tatva AI change review (Accept change or Reject): no analytics screen id yet (the ScreenId list is a contract).
  'ai/proposal/[planId]/[proposalId]': null,
  // EC-010 and EC-019: no analytics screen id yet (the ScreenId list is a contract).
  'ai/redesign/products/[id]': null,
  // EC-011 EC-R-10 versions: no analytics screen id yet (the ScreenId list is a contract).
  'ai/versions/[projectId]': null,
  // ARD 04B AI Redesign workspace: no analytics screen id yet (the ScreenId list is a contract).
  'ai/workspace': null,
  'ai/workspace/[projectId]': null,
  'ai/workspace/history/[projectId]': null,
  'ai/workspace/idea': null,
  'ai/workspace/idea/[runId]': null,
  // TB-11: AI-07, AI-08 or AI-09 by the tool in the route, recorded by the route itself.
  'pro-tools/[conversationId]/[tool]': 'self',
  'app/update': 'A-16',
  'boards/[id]/edit': 'B-03',
  'boards/[id]': 'B-02',
  // SMC-26 "Request supplier quotes": no analytics screen id yet (the ScreenId list is a contract).
  'boards/[id]/quotes': null,
  'boards/[id]/share': 'B-05',
  'boards/[id]/preview': 'B-06',
  'boards/[id]/canvas': 'B-04',
  'boards/[id]/present': 'B-07',
  'boards/shared/[id]/present': 'B-07',
  boards: 'self',
  // SMC-06: the template gallery belongs to the canvas screens.
  'canvases/templates': 'B-04',
  'boards/new': 'B-03',
  'boards/shared/[id]': 'B-06',
  'canvas/search': 'C-03',
  // G-17: a canvas document by id draws the same canvas screen as boards/[id]/canvas.
  'canvases/[id]': 'B-04',
  canvases: 'B-04',
  moodboards: 'B-04',
  // Design Studio Phase 1 (28-DESIGN-STUDIO doc 07).
  studio: 'ST-01',
  'studio/[id]': 'ST-02',
  // G-08: Collections on the phone (COL-01 to COL-05).
  collections: 'COL-01',
  'collections/[family]': 'COL-02',
  'collections/[family]/[node]': 'COL-03',
  'collections/c/[slug]': 'COL-04',
  'designs/[...path]': 'COL-05',
  // G-10: the project spine on the phone (HP-01 to HP-03).
  'home-projects': 'HP-01',
  'home-projects/[id]': 'HP-02',
  'home-projects/activity/[id]': null,
  'home-projects/item/[id]': null,
  library: 'HP-03',
  // TC3.3 (D-TC-46): ST-02 for a library design, on its own route.
  'studio/library/[id]': 'ST-02',
  // TC-2 (TC2.5): ST-03 Studio search.
  'studio/search': 'ST-03',
  // TC-4b (D-TC-68): ST-04 Category page, deep link tatva://studio/category/{slug}.
  'studio/category/[slug]': 'ST-04',
  // Design studio slice (26-AI-DESIGN-PLATFORM doc 05; DS ids are new in contracts 0.40.0).
  design: 'DS-01',
  'design/new': 'DS-02',
  'design/[id]': 'DS-03',
  'design/[id]/edit': 'DS-04',
  // TB-9 (D-TB-82): the design assistant, opened from the DS-04 chip "Talk it through".
  'design/[id]/assistant': 'DS-06',
  // Room to real: "Visualise in Real Life" (the room in 3D and its Tatva AI visual ideas).
  'design/[id]/real': 'DS-07',
  'design/shared/[token]': 'DS-05',
  'discover/results': 'H-31',
  'ideas/[id]': 'C-02',
  locality: 'H-04',
  'messages/[id]': 'M-02',
  'messages/new/[slug]': 'M-03',
  // P2.5 shared project (086-087): no analytics screen id yet (the ScreenId list is a contract).
  'messages/plan/[planId]': null,
  'messages/shared/[shareId]': null,
  'messages/on-hold': 'M-01',
  notifications: 'A-13',
  'onboarding/consent': 'A-18',
  'onboarding/homeowner/place': null,
  'onboarding/name': 'A-05',
  'onboarding/pro/area': 'P-03',
  'onboarding/pro/category': 'P-02',
  // Sign-up additions (D-PM-06): no analytics screen id yet (the ScreenId list is a contract).
  'onboarding/pro/extras': null,
  'onboarding/pro': 'P-01',
  'onboarding/pro/portfolio': 'P-05',
  // HZ-01: pincodes and travel, then work preferences, are parts of step 3 (service area).
  'onboarding/pro/preferences': 'P-03',
  'onboarding/pro/reach': 'P-03',
  'onboarding/pro/preview': 'P-07',
  'onboarding/pro/services': 'P-04',
  'onboarding/pro/verification': 'P-06',
  'onboarding/role': 'A-06',
  'pro/portfolio/[projectId]': 'P-14',
  'pro/portfolio': null,
  'pro/profile': 'P-12',
  // HZ-02: the profile checklist belongs to Edit profile; the client preview to the P-07 preview.
  'pro/completeness': 'P-12',
  'pro/preview-as-client': 'P-07',
  'pro/verification/documents': 'P-06',
  'pro/verification': 'P-11',
  'professionals/[slug]': 'H-32',
  'professionals/[slug]/work/[projectId]': 'H-34',
  'projects/[id]': 'H-34',
  // dp-search: universal search over Projects, Ideas, People and Collections (038-040).
  search: 'C-05',
  'sign-in': 'A-03',
  'sign-in/verify': 'A-04',
  suspended: 'A-17',
  welcome: 'A-02',
  // BF-151 (DS-041) home plans viewer and BF-141 (DS-055) site visit: switched off, no screen id
  // assigned yet (int-17); null until the analytics catalogue names them.
  plans: null,
  'plans/[id]': null,
  'plans/new': null,
  'plans/visit/[visitId]': null,
  // Design parity P2.10 (106 to 111): site capture, behind the same switch as the site visit.
  'plans/capture/[planId]': null,
  'plans/capture/[planId]/[roomId]': null,
  // Scenario 2 W3.02: the plan's specification lines and their physical samples.
  'plans/samples/[id]': null,
  // Design parity P4.1 (066, 067): plan editing and drawing issues; no analytics screen id yet
  // (the ScreenId list is a contract).
  'plans/edit/[id]': null,
  'plans/drawings/[id]': null,
  // Design parity P2.18 (076, 077): review a plan version with pin comments; no screen id yet.
  'plans/review/[id]': null,
  // EC-019: a home project's people and checklist (EC-J-06); products (EC-P-02 to EC-P-06).
  'plans/project/[id]': null,
  'products/browse': null,
  'products/[id]': null,
  // Design parity P2.14 (070): compare two or three products side by side.
  'products/compare': null,
  'products/enquiries': null,
  'products/enquiries/[id]': null,
  // PR-1 project record (PR1.3, D-PR1-17, D-PR1-18, D-PR1-43).
  'record/[id]': 'PR-01',
  'record/[id]/estimate/[v]': 'PR-02',
  'record/[id]/changes/[v]': 'PR-03',
  'record/new/[conversationId]': 'PR-10',
  'record/[id]/edit': 'PR-11',
  // Scenario 2 W4.04: agreed milestones. PR-04 is the timeline; the milestone page is PR-04a for the
  // homeowner and PR-12 for the professional, so it is not one fixed id.
  'record/[id]/milestones': 'PR-04',
  'record/[id]/milestones/[mid]': null,
  // Scenario 2 W4.01: the snag list. PR-05 is the list; the snag page is PR-05a, which the canonical
  // screen id pattern (two digits) cannot carry, so it records none, as the milestone page.
  'record/[id]/issues': 'PR-05',
  'record/[id]/issues/[issueId]': null,
  // Design parity P2.4 (screens 026, 028): the job's activity feed over P0.2.
  'record/[id]/activity': 'PR-15',
  // Scenario 2 W4.02: structured handover, both seats.
  'record/[id]/handover': 'PR-06',
  'pro/records': 'PR-13',
  record: 'PR-14',
  // Design parity P2.17 (screen 073): the approvals inbox. No analytics screen id yet (the ScreenId
  // list is a contract), as the credits ledger.
  approvals: null,
};

/** The route key for a segments list: `['boards', '[id]', 'index']` is `boards/[id]`. */
export function routeKey(segments: readonly string[]): string {
  const parts = [...segments];
  while (parts.at(-1) === 'index') parts.pop();
  return parts.join('/');
}

/**
 * One `screen_viewed` per route entered, from the root layout (P15 7.9). Re-renders never record
 * again; moving to the same route with other params (a second project) keeps the key and is not
 * a new visit (D-P15-19).
 */
export function useRouteScreenViews(): void {
  const segments = useSegments() as string[];
  const key = routeKey(segments);
  useEffect(() => {
    const id = ROUTE_SCREENS[key];
    if (typeof id === 'string' && id !== 'self') track('screen_viewed', {}, id);
  }, [key]);
}

/** A route key as a pattern over real paths: groups vanish, `[param]` is one path segment. */
const PATTERNS = Object.entries(ROUTE_SCREENS)
  .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== 'self')
  .map(([key, id]) => {
    const parts = key.split('/').filter((p) => !/^\(.*\)$/.test(p));
    const source = parts
      .map((p) => (/^\[.+\]$/.test(p) ? '[^/]+' : p.replace(/[.-]/g, '\\$&')))
      .join('/');
    return { re: new RegExp(`^/${source}$`), id };
  });

/**
 * The screen id for a path such as "/professionals/kavya-rao" (the sign-in `returnTo`), or null.
 * Used for `source_screen_id`; the path itself never leaves the app.
 */
export function screenForPath(path: string | null): string | null {
  if (!path) return null;
  const clean = path.split('?')[0]!.replace(/\/$/, '') || '/';
  if (clean === '/') return 'H-30';
  return PATTERNS.find((p) => p.re.test(clean))?.id ?? null;
}
