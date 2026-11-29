import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HomeownerHome } from '@/components/home/HomeownerHome';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAnalytics } from '@/lib/analytics';
import { resetAppFlags } from '@/lib/boards';
import { resetDiscoveryCache } from '@/lib/discovery';
import { signInFlow } from '@/lib/sign-in-flow';

type RequestOpts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockPush = jest.fn<void, unknown[]>();
const mockNavigate = jest.fn<void, unknown[]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      navigate: (...a: unknown[]) => mockNavigate(...a),
      replace: jest.fn(),
      back: jest.fn(),
      canGoBack: () => true,
    },
    Redirect: () => null,
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});

const mockViewed: string[] = [];
jest.mock('@/lib/analytics', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@/lib/analytics');
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    ...actual,
    useScreenViewed: (screenId: string | null) =>
      useEffect(() => {
        if (screenId) mockViewed.push(screenId);
      }, [screenId]),
  };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    name: string;
    constructor(_d: unknown, name: string) {
      this.name = name;
    }
    get exists() {
      return mockFiles.has(this.name);
    }
    create() {
      mockFiles.set(this.name, '');
    }
    write(s: string) {
      mockFiles.set(this.name, s);
    }
    text() {
      return Promise.resolve(mockFiles.get(this.name) ?? '');
    }
    delete() {
      mockFiles.delete(this.name);
    }
  },
}));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ME = {
  id: id(1),
  name: 'Ananya Rao',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
  consent: { required: false, reason: null, notice_ids: [] },
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: true,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  professional: null,
} as unknown as Me;
const mockAuth = {
  state: { kind: 'signed_in', me: ME } as { kind: 'signed_in'; me: Me },
  setMe: jest.fn(),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const ref = (n: number, name: string) => ({
  id: id(n),
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
});
const TRADES = ['Interior Designer', 'Contractor', 'Carpenter', 'Architect'].map((n, i) => ({
  ...ref(100 + i, n),
  sort_order: i,
}));
const SECTOR56 = ref(300, 'Sector 56');
const card = (n: number) => ({
  id: id(400 + n),
  slug: `pro-${n}`,
  display_name: `Pro ${n}`,
  business_name: null,
  primary_category: ref(100, 'Interior Designer'),
  categories: [ref(100, 'Interior Designer')],
  localities: [SECTOR56],
  years_experience: 9,
  cover: null,
  verified_at: '2026-08-12T05:30:00.000Z',
  first_reply_median_s: null,
  is_sample: false,
});
const feed = (n: number, locality: typeof SECTOR56 | null = SECTOR56) => ({
  categories: TRADES,
  near_you: { locality, professionals: Array.from({ length: n }, (_, i) => card(i + 1)) },
  conversations: [],
  upcoming_consultations: [],
  updates: [],
  is_first_run: true,
});
let onHome: () => unknown;
let onContinue: () => unknown;
let onAiStatus: () => unknown;
let flagsOn: { canvas: boolean; boards: boolean; canvas_prefs: boolean; ai: boolean };

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockNavigate.mockReset();
  mockFiles.clear();
  mockParams = {};
  mockAuth.state = { kind: 'signed_in', me: ME };
  resetDiscoveryCache();
  resetAnalytics();
  signInFlow.reset();
  resetAppFlags();
  flagsOn = { canvas: false, boards: false, canvas_prefs: false, ai: false };
  onHome = () => feed(5);
  onContinue = () => continueOf();
  onAiStatus = () => aiStatus();
  mockViewed.length = 0;
  mockRequest.mockImplementation((path) => {
    if (path === '/home/continue') {
      const v = onContinue();
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    if (path === '/ai/status') {
      const v = onAiStatus();
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    if (path === '/home') {
      const v = onHome();
      return v instanceof Promise ? v : Promise.resolve(v);
    }
    if (path === '/taxonomy/categories?listed=true')
      return Promise.resolve({
        data: TRADES.map((t) => ({
          ...t,
          description: null,
          requires_registration: null,
          version: 1,
        })),
      });
    if (path === '/locations') return Promise.resolve({ data: [] });
    if (path === '/app/flags') return Promise.resolve(flagsOn);
    if (path.startsWith('/notifications')) return Promise.resolve({ unread: 0, data: [] });
    if (path.startsWith('/professionals'))
      return Promise.resolve({ data: [], next_cursor: null, meta: null });
    if (path === '/events') return Promise.resolve({ results: [] });
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const netinfo = () =>
  jest.requireMock<{ __emit: (s: object) => void }>('@react-native-community/netinfo');
afterEach(() => {
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const show = (ui: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};
const press = async (name: string | RegExp, role: 'button' | 'link' | 'search' = 'button') => {
  await act(async () => {
    fireEvent.press(screen.getAllByRole(role, { name })[0]!);
    await Promise.resolve();
  });
  await flush();
};

const AT = '2026-10-28T08:00:00.000Z';
const conversation = (n: number, unread = 0) => ({
  id: id(300 + n),
  status: 'active',
  origin: 'enquiry',
  counterpart: {
    kind: 'professional',
    professional_id: id(n),
    slug: `pro-${n}`,
    display_name: `Kavya ${n}`,
    cover: null,
    is_former_member: false,
    available: true,
  },
  category: null,
  locality: null,
  last_message: { snippet: `Hello ${n}`, kind: 'text', sender_is_me: false, created_at: AT },
  last_message_at: `2026-10-2${n}T08:00:00.000Z`,
  unread_count: unread,
  can_send: true,
  read_only_reason: null,
  has_open_consultation: false,
  created_at: '2026-10-20T08:00:00.000Z',
  enquiry_at: '2026-10-20T08:00:00.000Z',
});
const board = (n: number, at = AT) => ({
  id: id(500 + n),
  name: `Living room ${n}`,
  room_type: null,
  cover: null,
  cover_kind: 'empty',
  cover_swatches: [],
  thumbs: [],
  item_count: 14,
  tag: null,
  last_edited_at: at,
});
const run = (n: number, status: string, at = AT) => ({
  id: id(600 + n),
  capability: 'room_redesign',
  status,
  created_at: at,
  kept_count: status === 'done' ? 1 : 0,
  cover_output_id: null,
});
type Source = { status: 'ok'; items: unknown[] } | { status: 'failed' } | { status: 'off' };
function continueOf(
  over: { conversations?: Source; boards?: Source; ai_designs?: Source } = {},
): object {
  const sources = {
    conversations: over.conversations ?? { status: 'ok', items: [] },
    boards: over.boards ?? { status: 'off' },
    ai_designs: over.ai_designs ?? { status: 'off' },
  };
  return {
    ...sources,
    has_continuable: Object.values(sources).some((s) => s.status === 'ok' && s.items.length > 0),
  };
}
function aiStatus(over: { enabled?: boolean; paused?: boolean; redesign?: object | null } = {}) {
  return {
    enabled: over.enabled ?? true,
    paused: over.paused ?? false,
    consent: { required: false, given_at: AT, notice_id: id(9), notice_version: '1' },
    active_run_id: null,
    capabilities:
      over.redesign === null ? {} : { room_analysis: { enabled: true, ...(over.redesign ?? {}) } },
    data_processing_regions: ['in'],
  };
}

describe('H-10 Design with Tatva AI band (70.1, D-A1-05)', () => {
  const band = () => screen.queryByRole('link', { name: /^Design with Tatva AI\./ });

  it('is absent while features.ai is off, and never asks /ai/status', async () => {
    show(<HomeownerHome />);
    await flush();
    expect(band()).toBeNull();
    expect(mockRequest.mock.calls.some(([p]) => p === '/ai/status')).toBe(false);
  });

  it('features.ai on: the band with its line, tagged, pushing AI-01 on the Home stack', async () => {
    flagsOn = { ...flagsOn, ai: true };
    show(<HomeownerHome />);
    await flush();
    const link = band()!;
    expect(link.props.accessibilityLabel).toBe(
      'Design with Tatva AI. Photograph your room and explore concepts to discuss with a professional.. Made with Tatva AI',
    );
    await act(async () => {
      fireEvent.press(link);
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith('/ai');
  });

  it.each([
    ['switched off on the server', aiStatus({ enabled: false })],
    ['paused', aiStatus({ paused: true })],
    ['the redesign capability off', aiStatus({ redesign: { enabled: false } })],
    ['no redesign capability', aiStatus({ redesign: null })],
  ])(
    'Tatva AI unavailable (%s): "Not available right now." and the band stays',
    async (_why, st) => {
      flagsOn = { ...flagsOn, ai: true };
      onAiStatus = () => st;
      show(<HomeownerHome />);
      await flush();
      expect(band()!.props.accessibilityLabel).toMatch(
        /^Design with Tatva AI\. Not available right now\./,
      );
    },
  );

  it('limit reached only with a real remaining 0 and a reset date', async () => {
    flagsOn = { ...flagsOn, ai: true };
    onAiStatus = () =>
      aiStatus({ redesign: { remaining: 0, reset_at: '2026-11-01T00:00:00.000Z' } });
    show(<HomeownerHome />);
    await flush();
    expect(band()!.props.accessibilityLabel).toMatch(
      /You've used this month's designs\. They renew on Sun 1 Nov 2026\./,
    );
  });

  it('no remaining from the server: no limit line is invented (OD-08)', async () => {
    flagsOn = { ...flagsOn, ai: true };
    onAiStatus = () => aiStatus({ redesign: { remaining: 3 } });
    show(<HomeownerHome />);
    await flush();
    expect(band()!.props.accessibilityLabel).toMatch(/Photograph your room/);
  });

  it('the status check failing keeps the band and its own line', async () => {
    flagsOn = { ...flagsOn, ai: true };
    onAiStatus = () => Promise.reject(new ApiError('SERVICE_UNAVAILABLE', 503, 'down'));
    show(<HomeownerHome />);
    await flush();
    expect(band()!.props.accessibilityLabel).toMatch(/Photograph your room/);
  });

  it('Shop not launched: Professionals, then Canvas full width, then the band', async () => {
    flagsOn = { canvas: true, boards: true, canvas_prefs: false, ai: true };
    show(<HomeownerHome />);
    await flush();
    const links = screen.getAllByRole('link').map((l) => String(l.props.accessibilityLabel));
    const tiles = links.filter((l) => /^(Professionals|Canvas|Design with Tatva AI)\./.test(l));
    expect(tiles.map((l) => l.split('.')[0])).toEqual([
      'Professionals',
      'Canvas',
      'Design with Tatva AI',
    ]);
  });
});

describe('H-11 continue rows (70.2, D-70-3, D-A1-03)', () => {
  const rowsOf = () =>
    screen
      .getAllByRole('button')
      .map((b) => String(b.props.accessibilityLabel ?? ''))
      .filter((l) => /^(Kavya|Living room|Redesign)/.test(l));

  it('a board with items alone makes Home H-11, recorded as H-11', async () => {
    onContinue = () => continueOf({ boards: { status: 'ok', items: [board(1)] } });
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText('Pick up where you left off')).toBeTruthy();
    expect(screen.getAllByText('Living room 1').length).toBeGreaterThan(0);
    expect(mockViewed).toEqual(['H-11']);
  });

  it('nothing to continue: H-10, recorded as H-10', async () => {
    show(<HomeownerHome />);
    await flush();
    expect(screen.queryByText('Pick up where you left off')).toBeNull();
    expect(mockViewed).toEqual(['H-10']);
  });

  it('four mixed rows, needs you first, at most four and two conversations', async () => {
    onContinue = () =>
      continueOf({
        conversations: { status: 'ok', items: [conversation(5), conversation(4, 2)] },
        boards: {
          status: 'ok',
          items: [board(1, '2026-10-27T08:00:00.000Z'), board(2, '2026-10-20T08:00:00.000Z')],
        },
        ai_designs: { status: 'ok', items: [run(1, 'done', '2026-10-26T08:00:00.000Z')] },
      });
    show(<HomeownerHome />);
    await flush();
    const rows = rowsOf();
    expect(rows).toHaveLength(4);
    // Unread first, then newest: the board (27 Oct), the AI design (26 Oct), the read conversation
    // (25 Oct); the older board (20 Oct) is the fifth and is left out.
    expect(rows.map((r) => r.split(',')[0])).toEqual([
      'Kavya 4',
      'Living room 1',
      'Redesign',
      'Kavya 5',
    ]);
    expect(rows[1]).toBe('Living room 1, board, 14 items');
  });

  it('an AI design row carries the tag and its line, and opens AI-10 at that design', async () => {
    onContinue = () =>
      continueOf({
        ai_designs: { status: 'ok', items: [run(1, 'done', '2026-10-01T08:00:00.000Z')] },
      });
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText('Saved Thu 1 Oct 2026')).toBeTruthy();
    expect(screen.getByLabelText('Made with Tatva AI')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: /^Redesign, made with Tatva AI/ }));
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/ai/history',
      params: { focus: id(601) },
    });
  });

  it('generating and failed rows: neutral lines, opening AI-01', async () => {
    onContinue = () =>
      continueOf({
        ai_designs: { status: 'ok', items: [run(1, 'running'), run(2, 'failed')] },
      });
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText('Generating')).toBeTruthy();
    expect(screen.getByText("Didn't finish. Try again.")).toBeTruthy();
    await act(async () => {
      fireEvent.press(
        screen.getByRole('button', { name: /^Redesign, made with Tatva AI, Generating/ }),
      );
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith('/ai');
  });

  it('partial data: a failed source is one line with Try again, the other rows stay', async () => {
    onContinue = () =>
      continueOf({
        conversations: { status: 'ok', items: [conversation(4)] },
        boards: { status: 'failed' },
      });
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText("Boards couldn't load. Try again.")).toBeTruthy();
    expect(screen.getByText('Hello 4')).toBeTruthy();
    const before = mockRequest.mock.calls.filter(([p]) => p === '/home/continue').length;
    await press('Try again');
    expect(mockRequest.mock.calls.filter(([p]) => p === '/home/continue').length).toBe(before + 1);
  });

  it('the continue read failing falls back to the conversations GET /home carries', async () => {
    onContinue = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'boom'));
    onHome = () => ({ ...feed(5), conversations: [conversation(4)], is_first_run: false });
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText('Pick up where you left off')).toBeTruthy();
    expect(screen.getByText('Hello 4')).toBeTruthy();
    expect(mockViewed).toEqual(['H-11']);
  });

  it('offline with a cached copy: the cached rows and "Last updated"', async () => {
    onContinue = () => continueOf({ boards: { status: 'ok', items: [board(1)] } });
    const first = show(<HomeownerHome />);
    await flush();
    first.unmount();
    resetDiscoveryCache();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    onContinue = () => Promise.reject(new NetworkError('offline', false));
    onHome = () => Promise.reject(new NetworkError('offline', false));
    show(<HomeownerHome />);
    await flush();
    expect(screen.getAllByText('Living room 1').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^Last updated /).length).toBeGreaterThan(0);
  });

  it('with every switch off the server answers off, and Home has no board or Tatva AI rows', async () => {
    onContinue = () => continueOf({ conversations: { status: 'ok', items: [conversation(4)] } });
    show(<HomeownerHome />);
    await flush();
    expect(rowsOf().every((r) => r.startsWith('Kavya'))).toBe(true);
    expect(screen.queryByLabelText('Made with Tatva AI')).toBeNull();
    expect(screen.queryByRole('link', { name: /^Canvas\./ })).toBeNull();
    expect(screen.queryByRole('link', { name: /^Design with Tatva AI\./ })).toBeNull();
  });
});
