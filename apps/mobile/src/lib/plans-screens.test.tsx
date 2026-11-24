import { act, fireEvent, screen } from '@testing-library/react-native';
import type { AppFeatures, FeatureFlagId, Me, PlanRoomLink } from '@tatva/contracts';
import { CHECKS_SCREENING_LINE, gridPlan } from '@tatva/design';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type * as ReactModule from 'react';
import type * as Zod from 'zod';
import AccountScreen from '@/app/(tabs)/account';
import PlansLayout from '@/app/plans/_layout';
import { PLAN_APP } from '@/components/plans/copy';
import { PlanListScreen, PlanViewerScreen } from '@/components/plans/PlanScreens';
import type * as ApiModule from '@/lib/api';
import { baseMe, emitConnection, show } from '@/lib/testing/fixtures';
import { refreshFeatures, resetFeatures } from './features';
import { AT, homeDetail, homePlan, PLAN_ID, PROJECT_ID } from './plan-test-fixtures';
import { planUnits, roomRows } from './plan-view-model';
import { forgetPlans } from './plans';

/**
 * BF-151 section 15 / DS-041 section 13: the phone's home plan screens. The list groups plans by
 * home project; the viewer has Plan, Rooms, 3D and Checks; rooms show provenance in words and open
 * a linked room design; 404, a newer scene, and offline with and without a plan in memory each say
 * so; the switch and sign-in gate the route group and the Account row; the phone only ever reads.
 */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const mockTrack = jest.fn<void, unknown[]>();
jest.mock('@/lib/analytics', () => ({
  track: (...a: unknown[]) => mockTrack(...a),
  useScreenView: () => undefined,
}));
const mockPush = jest.fn<void, unknown[]>();
const mockSegments = { current: ['plans'] as string[] };
const mockRedirect = jest.fn<void, unknown[]>();
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: jest.fn(),
      back: jest.fn(),
      canGoBack: () => true,
    },
    Redirect: ({ href }: { href: string }) => {
      mockRedirect(href);
      return null;
    },
    Stack: () => React.createElement('Text', null, 'plans-stack'),
    useLocalSearchParams: () => ({}),
    useSegments: () => mockSegments.current,
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAuth = {
  state: { kind: 'signed_in', me: null as unknown as Me } as
    { kind: 'signed_in'; me: Me } | { kind: 'signed_out' } | { kind: 'loading' },
  signIn: jest.fn(),
  forget: jest.fn(),
  signOut: jest.fn(),
  setMe: jest.fn(),
};
jest.mock('@/lib/app-status', () => ({
  AppStatusProvider: ({ children }: { children: unknown }) => children,
  useAppStatus: () => ({ state: { kind: 'loading' }, refresh: jest.fn() }),
}));
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return {
    AuthProvider: ({ children }: { children: unknown }) => children,
    useAuth: () => mockAuth,
    NoContent: z.undefined(),
  };
});

const flags = (on: FeatureFlagId[]): AppFeatures => ({
  flags: Object.fromEntries(on.map((id) => [id, { state: 'on', missing: [] }])),
});
const detail = homeDetail();
const ANOTHER = '00000000-0000-4000-8000-0000000b1512';
const DESIGN = '00000000-0000-4000-8000-0000000b1513';
const summary = (id: string, title: string, project: string | null, updated = AT) => ({
  id,
  title,
  current_version: 1,
  status: 'user_edited' as const,
  errors: 0,
  warnings: 0,
  updated_at: updated,
  project_id: project,
});
const link = (roomId: string): PlanRoomLink => ({
  id: '00000000-0000-4000-8000-0000000b1514',
  plan_id: PLAN_ID,
  plan_room_id: roomId,
  design_project_id: DESIGN,
  linked_plan_version: 1,
  linked_design_version: 1,
  reviewed_plan_version: 1,
  reviewed_design_version: 1,
  plan_changed: false,
  room_changed: false,
  created_at: AT,
});

type Routes = Record<string, () => Promise<unknown>>;
function serve(routes: Routes, features: FeatureFlagId[] = ['plan_app_viewer']) {
  mockRequest.mockImplementation((path: string) => {
    if (path === '/app/features') return Promise.resolve(flags(features));
    const r = routes[path];
    return r ? r() : new Promise(() => undefined);
  });
}
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

beforeEach(() => {
  mockRequest.mockReset();
  mockTrack.mockReset();
  mockPush.mockReset();
  mockRedirect.mockReset();
  resetFeatures();
  forgetPlans();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  emitConnection(true, true);
});

afterEach(() => {
  // Every request the phone made was a read (DS-041 criterion: no PUT, POST or DELETE to /plans).
  for (const [path, opts] of mockRequest.mock.calls)
    expect({ path, method: opts?.method ?? 'GET' }).toEqual({ path, method: 'GET' });
});

describe('the list (DS-041 item 3)', () => {
  it('groups plans under their home projects, newest first', async () => {
    serve({
      '/home-projects?archived=false&limit=50': () =>
        Promise.resolve({
          items: [
            {
              id: PROJECT_ID,
              name: 'Gurugram house',
              archived: false,
              plan_count: 2,
              updated_at: AT,
              cover: null,
            },
          ],
          next_cursor: null,
        }),
      '/plans': () =>
        Promise.resolve({
          items: [
            summary(PLAN_ID, 'Our home', PROJECT_ID, '2026-11-10T08:00:00.000Z'),
            summary(ANOTHER, 'Second try', PROJECT_ID, '2026-11-15T08:00:00.000Z'),
            summary('00000000-0000-4000-8000-0000000b1515', 'Loose plan', null),
          ],
        }),
    });
    show(<PlanListScreen />);
    await flush();
    expect(screen.getByText('Your home plans')).toBeTruthy();
    expect(screen.getByText('Gurugram house')).toBeTruthy();
    expect(screen.getByText(PLAN_APP.otherPlans)).toBeTruthy();
    const titles = screen
      .getAllByText(/^(Our home|Second try|Loose plan)$/)
      .map((n) => n.props.children as string);
    expect(titles).toEqual(['Second try', 'Our home', 'Loose plan']);
    expect(screen.getAllByText(/^Changed by you, updated/).length).toBe(3);
    fireEvent.press(screen.getByText('Our home'));
    expect(mockPush).toHaveBeenCalledWith(`/plans/${PLAN_ID}?from=list`);
  });

  it('says where to make a plan when there is none', async () => {
    serve({
      '/home-projects?archived=false&limit=50': () =>
        Promise.resolve({ items: [], next_cursor: null }),
      '/plans': () => Promise.resolve({ items: [] }),
    });
    show(<PlanListScreen />);
    await flush();
    expect(screen.getByTestId('plans-empty').props.children).toMatch(
      /^Your home plans appear here\. Make one on a laptop or tablet/,
    );
  });

  it('shows words while loading and a retry on error', async () => {
    serve({});
    const { unmount } = show(<PlanListScreen />);
    expect(screen.getByText(PLAN_APP.listLoading)).toBeTruthy();
    unmount();
    serve({ '/plans': () => Promise.reject(new Error('down')) });
    show(<PlanListScreen />);
    await flush();
    expect(screen.getByText(PLAN_APP.listError)).toBeTruthy();
  });
});

describe('the viewer (DS-041 items 5 to 13, BF-151 items 1 to 3, 10)', () => {
  const viewer = (routes: Routes = {}) =>
    serve({
      [`/plans/${PLAN_ID}`]: () => Promise.resolve(detail),
      [`/plans/${PLAN_ID}/room-links`]: () =>
        Promise.resolve({ items: [link(detail.scene.rooms[0]!.id)] }),
      ...routes,
    });

  it('says "Opening your plan" while it loads', () => {
    serve({});
    show(<PlanViewerScreen id={PLAN_ID} />);
    expect(screen.getByText('Opening your plan')).toBeTruthy();
  });

  it('shows the plan with its status in words and the four tabs, view only', async () => {
    viewer();
    show(<PlanViewerScreen id={PLAN_ID} from="list" />);
    await flush();
    expect(screen.getByText(/^Checked by Tatva's rules\. View only on the phone\.$/)).toBeTruthy();
    for (const t of ['Plan', 'Rooms', '3D', 'Checks']) expect(screen.getByText(t)).toBeTruthy();
    expect(screen.getByTestId('plan-2d')).toBeTruthy();
    expect(screen.getByText('Fit')).toBeTruthy();
    expect(mockTrack).toHaveBeenCalledWith('plan_app_viewer_opened', {
      plan_id: PLAN_ID,
      from: 'list',
      ask: false,
    });
  });

  it('Rooms: names, sizes, provenance words, direction, and the room designer link', async () => {
    viewer();
    show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    fireEvent.press(screen.getByText('Rooms'));
    expect(screen.getByLabelText('Kitchen, 13 ft 1 in by 11 ft 10 in, north-west')).toBeTruthy();
    expect(screen.getByText('Kitchen, 13 ft 1 in x 11 ft 10 in, 146 sq ft')).toBeTruthy();
    expect(screen.getAllByText(/^Tatva's guess, please check, /).length).toBe(4);
    fireEvent.press(screen.getByText(PLAN_APP.openRoom));
    expect(mockPush).toHaveBeenCalledWith(`/design/${DESIGN}`);
    // The three rooms with no link say why.
    expect(screen.getAllByText(PLAN_APP.notLinked)).toHaveLength(3);
  });

  it('3D draws the massing view, and refuses a plan over the face cap with the message', async () => {
    viewer();
    const { unmount } = show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    fireEvent.press(screen.getByText('3D'));
    expect(screen.getByTestId('plan-iso')).toBeTruthy();
    expect(screen.getByText('Turn left')).toBeTruthy();
    unmount();
    const big = homeDetail(gridPlan(400));
    serve({ [`/plans/${PLAN_ID}`]: () => Promise.resolve(big) });
    show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    fireEvent.press(screen.getByText('3D'));
    expect(
      screen.getByText(
        "This home is too large for the phone's 3D view. The 2D plan shows everything.",
      ),
    ).toBeTruthy();
  });

  it('Checks shows the BF-120 cards read-only under the screening line', async () => {
    viewer();
    show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    fireEvent.press(screen.getByText('Checks'));
    expect(screen.getByText(CHECKS_SCREENING_LINE)).toBeTruthy();
    expect(screen.getAllByText('Needs attention').length).toBeGreaterThan(0);
  });

  it('`?ask=1` opens the viewer with "Ask about this plan" open', async () => {
    viewer();
    show(<PlanViewerScreen id={PLAN_ID} ask />);
    await flush();
    expect(screen.getByText(PLAN_APP.askLead)).toBeTruthy();
    expect(mockTrack).toHaveBeenCalledWith('plan_app_viewer_opened', {
      plan_id: PLAN_ID,
      from: 'link',
      ask: true,
    });
  });

  it('a 404 says the plan is not available and shows no data', async () => {
    serve({
      [`/plans/${PLAN_ID}`]: () => Promise.reject(new ApiError('NOT_FOUND', 404, 'not found')),
    });
    show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    expect(screen.getByText(PLAN_APP.notAvailable)).toBeTruthy();
    expect(screen.queryByTestId('plan-2d')).toBeNull();
  });

  it('a scene this build cannot read asks for an app update', async () => {
    serve({
      [`/plans/${PLAN_ID}`]: () =>
        Promise.resolve({ ...detail, scene: { ...detail.scene, schema: 'plan-9' } }),
    });
    show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    expect(screen.getByText(PLAN_APP.newer)).toBeTruthy();
  });

  it('offline: the last plan opened this session, or a retry when there is none', async () => {
    viewer();
    const first = show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    first.unmount();
    emitConnection(false, false);
    serve({ [`/plans/${PLAN_ID}`]: () => Promise.reject(new NetworkError('req-1', false)) });
    const second = show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    expect(screen.getByText('You are offline. Showing the last plan you opened.')).toBeTruthy();
    expect(screen.getByTestId('plan-2d')).toBeTruthy();
    second.unmount();
    forgetPlans();
    show(<PlanViewerScreen id={PLAN_ID} />);
    await flush();
    expect(screen.getByText(PLAN_APP.offlineNoCache)).toBeTruthy();
    expect(screen.getByText(PLAN_APP.tryAgain)).toBeTruthy();
  });
});

describe('switch and sign-in (BF-151 section 14, SD-27 addendum)', () => {
  it('the route group goes home with no error screen while the switch is off', async () => {
    serve({}, []);
    await act(async () => {
      await refreshFeatures();
    });
    show(<PlansLayout />);
    expect(mockRedirect).toHaveBeenCalledWith('/');
  });

  it('G-03: a site visit (NTF-82) opens with the switch off when signed in', async () => {
    mockSegments.current = ['plans', 'visit', '[visitId]'];
    try {
      serve({}, []);
      await act(async () => {
        await refreshFeatures();
      });
      show(<PlansLayout />);
      expect(mockRedirect).not.toHaveBeenCalled();
      expect(screen.getByText('plans-stack')).toBeTruthy();
    } finally {
      mockSegments.current = ['plans'];
    }
  });

  it('G-03: a site visit still goes home when signed out', async () => {
    mockSegments.current = ['plans', 'visit', '[visitId]'];
    mockAuth.state = { kind: 'signed_out' };
    try {
      serve({}, []);
      await act(async () => {
        await refreshFeatures();
      });
      show(<PlansLayout />);
      expect(mockRedirect).toHaveBeenCalledWith('/');
    } finally {
      mockSegments.current = ['plans'];
    }
  });

  it('the route group goes home when signed out', async () => {
    mockAuth.state = { kind: 'signed_out' };
    serve({});
    await act(async () => {
      await refreshFeatures();
    });
    show(<PlansLayout />);
    expect(mockRedirect).toHaveBeenCalledWith('/');
  });

  it('the route group opens when the switch is on and the member is signed in', async () => {
    serve({});
    await act(async () => {
      await refreshFeatures();
    });
    show(<PlansLayout />);
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(screen.getByText('plans-stack')).toBeTruthy();
  });

  it('Account shows "Home plans (preview)" only while the switch is on', async () => {
    const account = { '/me': () => Promise.resolve(baseMe) };
    serve(account, []);
    await act(async () => {
      await refreshFeatures();
    });
    const off = show(<AccountScreen />);
    expect(await screen.findByLabelText('Privacy and consent')).toBeTruthy();
    expect(screen.queryByText('Home plans (preview)')).toBeNull();
    off.unmount();
    serve(account, ['plan_app_viewer']);
    await act(async () => {
      await refreshFeatures();
    });
    show(<AccountScreen />);
    fireEvent.press(await screen.findByText('Home plans (preview)'));
    expect(mockPush).toHaveBeenCalledWith('/plans');
  });
});

describe('read-only by construction (DS-041 criterion, BF-151 section 13)', () => {
  it('no file of the phone viewer sends a write or touches device storage', () => {
    const root = join(__dirname, '..');
    for (const f of [
      'lib/plans.ts',
      'lib/plan-conversation.ts',
      'lib/plan-view-model.ts',
      'components/plans/PlanScreens.tsx',
      'components/plans/ConversationSheet.tsx',
      'components/plans/PlanView2D.tsx',
      'components/plans/PlanIso.tsx',
      'components/plans/RoomList.tsx',
      'components/plans/PlanChecks.tsx',
      'app/plans/_layout.tsx',
      'app/plans/index.tsx',
      'app/plans/[id].tsx',
    ]) {
      const src = readFileSync(join(root, f), 'utf8');
      expect({ f, write: /method:\s*'(?:PUT|POST|PATCH|DELETE)'/.test(src) }).toEqual({
        f,
        write: false,
      });
      expect({
        f,
        storage: /SecureStore|AsyncStorage|expo-file-system|offline-cache/.test(src),
      }).toEqual({
        f,
        storage: false,
      });
      expect({ f, assistant: /assistant\/turn|buildProposal|\/interpret/.test(src) }).toEqual({
        f,
        assistant: false,
      });
    }
  });
});

describe('provenance words (`06` section 6)', () => {
  it('a room the person measured says "You said"; an estimate says it is a guess', () => {
    const said = homePlan('user');
    expect(roomRows(said, planUnits(said)).map((r) => r.provenance)).toEqual(
      Array(4).fill('You said'),
    );
    const guess = homePlan('ai_estimate');
    expect(roomRows(guess, planUnits(guess)).every((r) => r.estimated)).toBe(true);
  });
});
