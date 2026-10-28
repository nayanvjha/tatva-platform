import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import DiscoverScreen from '@/app/(tabs)/index';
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
  mockRequest.mockImplementation((path) => {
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

describe('H-10 Home, door tiles (70.1)', () => {
  it('default with an area: display greeting, the Professionals tile, one rail, How Tatva works', async () => {
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByRole('header', { name: 'Hello, Ananya' })).toBeTruthy();
    expect(
      screen.getByText('Find a verified professional for your home in Gurugram.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Explore Tatva')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /^Professionals\. Architects, designers/ }),
    ).toBeTruthy();
    // Canvas is off: no Canvas door, and no search field or trade row on Home (70.1).
    expect(screen.queryByRole('link', { name: /^Canvas\./ })).toBeNull();
    expect(screen.queryByRole('search')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Carpenter' })).toBeNull();
    expect(screen.getByText('Verified professionals near Sector 56')).toBeTruthy();
    expect(screen.getByText('They work in your area.')).toBeTruthy();
    expect(
      screen.getAllByRole('link', { name: /^Pro \d, Interior Designer, verified$/ }),
    ).toHaveLength(5);
    expect(screen.getByLabelText('Verified professionals near Sector 56')).toBeTruthy();
    expect(screen.getByText('Our team checks every professional before they appear.')).toBeTruthy();
    expect(screen.queryByText('Where is your home?')).toBeNull();
    expect(mockRequest.mock.calls.filter(([p]) => p === '/home')).toHaveLength(1);
    await press(/^Professionals\./, 'link');
    expect(mockNavigate).toHaveBeenLastCalledWith({ pathname: '/', params: {} });
    await press('See all');
    expect(mockNavigate).toHaveBeenLastCalledWith({ pathname: '/', params: {} });
    fireEvent.press(screen.getByRole('link', { name: 'Pro 1, Interior Designer, verified' }));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'pro-1', from: 'H-10' },
    });
    expect(screen.getByRole('button', { name: 'How verification works' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Notifications/ })).toBeTruthy();
  });

  it('Canvas on: the Canvas door at full width opens the Canvas tab, and the line names ideas', async () => {
    flagsOn = { canvas: true, boards: true, canvas_prefs: false, ai: false };
    show(<HomeownerHome />);
    await flush();
    expect(
      screen.getByText('Find verified professionals and ideas for your home in Gurugram.'),
    ).toBeTruthy();
    await press(/^Canvas\. Real rooms by verified professionals/, 'link');
    expect(mockNavigate).toHaveBeenLastCalledWith('/canvas');
  });

  it('a sample professional carries the Sample tag and its name says so', async () => {
    onHome = () => ({
      ...feed(3),
      near_you: {
        locality: SECTOR56,
        professionals: [{ ...card(1), is_sample: true }, card(2), card(3)],
      },
    });
    show(<HomeownerHome />);
    await flush();
    expect(
      screen.getByRole('link', { name: 'Pro 1, Interior Designer, verified, sample' }),
    ).toBeTruthy();
    expect(screen.getAllByText('Sample')).toHaveLength(1);
  });

  it('no saved area: the area card, and the list for all of Gurugram', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, onboarding: { ...ME.onboarding, homeowner_done: false } },
    };
    onHome = () => feed(3, null);
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText('Where is your home?')).toBeTruthy();
    await press('Choose your area');
    expect(mockPush).toHaveBeenCalledWith('/locality');
    expect(screen.getByText('Verified professionals in Gurugram')).toBeTruthy();
    expect(screen.queryByText('They work in your area.')).toBeNull();
  });

  it('first arrival after sign-up: the welcome greeting', async () => {
    mockParams = { welcome: '1' };
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByRole('header', { name: 'Welcome to Tatva, Ananya.' })).toBeTruthy();
    expect(screen.getByText('Here are verified professionals who work in Gurugram.')).toBeTruthy();
  });

  it('one or two professionals: still the rail, without See all', async () => {
    onHome = () => feed(2);
    show(<HomeownerHome />);
    await flush();
    expect(screen.getAllByRole('link', { name: /^Pro / })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'See all' })).toBeNull();
    expect(screen.getByLabelText('Verified professionals near Sector 56')).toBeTruthy();
  });

  it('empty rail: the tiles stay; still verifying near the area, with See all of Gurugram', async () => {
    onHome = () => feed(0);
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByRole('link', { name: /^Professionals\./ })).toBeTruthy();
    expect(screen.getByText("We're still verifying professionals near Sector 56.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'See all' })).toBeNull();
    await press('See all of Gurugram');
    expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/', params: { area: 'all' } });
  });

  it('loading: the greeting and tiles are real; the rail waits', () => {
    onHome = () => new Promise(() => undefined);
    show(<HomeownerHome />);
    expect(screen.getByRole('header', { name: 'Hello, Ananya' })).toBeTruthy();
    expect(screen.getByLabelText('Loading professionals near you')).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Professionals\./ })).toBeTruthy();
  });

  it('rail error: the tiles stay, Try again reloads', async () => {
    onHome = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText("We couldn't load professionals near you")).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Professionals\./ })).toBeTruthy();
    onHome = () => feed(3);
    await press('Try again');
    expect(screen.getAllByRole('link', { name: /^Pro / })).toHaveLength(3);
  });

  it('offline: the saved copy with its time', async () => {
    const first = show(<HomeownerHome />);
    await flush();
    first.unmount();
    onHome = () => Promise.reject(new NetworkError('r', false));
    show(<HomeownerHome />);
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getAllByRole('link', { name: /^Pro / })).toHaveLength(5);
    expect(screen.getByText(/^Last updated \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
  });

  it('blocks are ordered slots: area, tiles, near you, how it works', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, onboarding: { ...ME.onboarding, homeowner_done: false } },
    };
    show(<HomeownerHome />);
    await flush();
    const text = screen.root
      .findAll((n) => (n.type as unknown) === 'Text')
      .map((n) => {
        const c: unknown = n.props.children;
        return Array.isArray(c) ? c.join('') : String(c);
      })
      .join('|');
    const at = (s: string) => text.indexOf(s);
    expect(at('Where is your home?')).toBeGreaterThan(-1);
    expect(at('Where is your home?')).toBeLessThan(at('Professionals'));
    expect(at('Professionals')).toBeLessThan(at('Verified professionals near Sector 56'));
    expect(at('Verified professionals near Sector 56')).toBeLessThan(at('How Tatva works'));
  });

  it('H-11: "Pick up where you left off" leads with at most two conversation rows', async () => {
    const conversation = (n: number) => ({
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
      last_message: {
        snippet: `Hello ${n}`,
        kind: 'text',
        sender_is_me: n === 2,
        created_at: '2026-10-25T08:00:00.000Z',
      },
      last_message_at: '2026-10-25T08:00:00.000Z',
      unread_count: n === 1 ? 1 : 0,
      can_send: true,
      read_only_reason: null,
      has_open_consultation: false,
      created_at: '2026-10-20T08:00:00.000Z',
      enquiry_at: '2026-10-20T08:00:00.000Z',
    });
    onHome = () => ({
      ...feed(5),
      conversations: [conversation(1), conversation(2), conversation(3)],
      is_first_run: false,
    });
    show(<HomeownerHome />);
    await flush();
    expect(screen.getByText('Pick up where you left off')).toBeTruthy();
    expect(screen.getByText('Hello 1')).toBeTruthy();
    expect(screen.getByText('You: Hello 2')).toBeTruthy();
    expect(screen.queryByText('Hello 3')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: /^Kavya 1/ }));
      await Promise.resolve();
    });
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/messages/[id]',
      params: { id: id(301), from: 'H-11' },
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'All messages' }));
      await Promise.resolve();
    });
    expect(mockNavigate).toHaveBeenCalledWith('/messages');
  });

  it('H-11 is absent with no conversations', async () => {
    show(<HomeownerHome />);
    await flush();
    expect(screen.queryByText('Pick up where you left off')).toBeNull();
  });
});

describe('H-30 opened from Home', () => {
  it('a trade circle opens the list with that trade; See all of Gurugram drops the area', async () => {
    mockParams = { category: id(102) };
    show(<DiscoverScreen />);
    await flush();
    expect(
      mockRequest.mock.calls.some(([p]) => p.startsWith(`/professionals?category=${id(102)}`)),
    ).toBe(true);
  });
});
