import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabsLayout from '@/app/(tabs)/_layout';
import DiscoverScreen from '@/app/(tabs)/index';
import ResultsScreen from '@/app/discover/results';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { flushEvents, resetAnalytics } from '@/lib/analytics';
import { resetDiscoveryCache } from '@/lib/discovery';

// Tests live outside src/app so expo-router never treats them as routes.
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
let mockParams: Record<string, string> = {};
const mockTabScreens: { name: string; options: Record<string, unknown> }[] = [];
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: jest.fn(),
      back: jest.fn(),
      canGoBack: () => true,
    },
    Redirect: () => null,
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    Tabs: Object.assign(({ children }: { children: React.ReactNode }) => children, {
      Screen: (p: { name: string; options: Record<string, unknown> }) => {
        mockTabScreens.push(p);
        return null;
      },
    }),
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
const ME: Me = {
  id: id(1),
  name: 'Ananya Rao',
  phone_last2: '10',
  email: null,
  email_verified: false,
  email_pending: false,
  locale: 'en-IN',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
  push_quiet_hours: true,
  contact_warning_seen: false,
  consent: { required: false, reason: null, notice_ids: [] },
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: true,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: '2026-10-01T00:00:00.000Z',
};
type AuthState = { kind: 'signed_out' } | { kind: 'signed_in'; me: Me };
const mockAuth = { state: { kind: 'signed_out' } as AuthState, setMe: jest.fn() };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const NAMES = [
  'Interior Designer',
  'Contractor',
  'Carpenter',
  'Architect',
  'Electrician',
  'Plumber',
  'Painter',
  'Modular',
  'Lighting',
];
const TRADES = NAMES.map((name, i) => ({
  id: id(100 + i),
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
  description: null,
  sort_order: i,
  requires_registration: null,
  version: 1,
}));
const CARPENTER = TRADES[2]!;
const AREAS = ['DLF Phase 2', 'Sector 54', 'Sector 56', 'Sushant Lok'].map((name, i) => ({
  id: id(200 + i),
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
  zone: null,
  sort_order: i,
}));
const SECTOR56 = AREAS[2]!;
const ref = (t: { id: string; slug: string; name: string }) => ({
  id: t.id,
  slug: t.slug,
  name: t.name,
});

const card = (n: number, name = `Pro ${n}`) => ({
  id: id(300 + n),
  slug: `pro-${n}`,
  display_name: name,
  business_name: null,
  primary_category: ref(CARPENTER),
  categories: [ref(CARPENTER)],
  localities: [ref(SECTOR56)],
  years_experience: 7,
  cover: null,
  verified_at: '2026-08-12T05:30:00.000Z',
  first_reply_median_s: null,
  is_sample: false,
});
const ORDERING = 'We show only professionals Tatva has verified.\nNo one pays to appear higher.';
const list = (
  n: number,
  opts: { next?: string | null; total?: number; suggestions?: unknown; first?: number } = {},
) => ({
  data: Array.from({ length: n }, (_, i) => card((opts.first ?? 0) + i + 1)),
  next_cursor: opts.next ?? null,
  meta: {
    ordering_explained: ORDERING,
    result_count: opts.total ?? n,
    match: {
      matched_kind: 'none',
      matched_category_id: null,
      matched_service_id: null,
      matched_locality_id: null,
    },
    suggestions: opts.suggestions ?? null,
  },
});

type Handler = (path: string, opts?: RequestOpts) => unknown;
let onList: Handler;
let savedArea: unknown = null;
const listCalls = () =>
  mockRequest.mock.calls
    .filter(([p]) => p.startsWith('/professionals'))
    .map(([p, o]) => [p, o?.body] as const);

beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockTabScreens.length = 0;
  mockFiles.clear();
  mockParams = {};
  mockAuth.state = { kind: 'signed_out' };
  savedArea = null;
  resetDiscoveryCache();
  resetAnalytics();
  onList = () => list(3);
  mockRequest.mockImplementation((path, opts) => {
    if (path === '/taxonomy/categories?listed=true') return Promise.resolve({ data: TRADES });
    if (path === '/locations') return Promise.resolve({ data: AREAS });
    if (path === '/me/homeowner-profile')
      return Promise.resolve({
        locality: savedArea,
        interest_category_ids: [],
        stage: null,
        home_type: null,
        budget_band: null,
        onboarded_at: null,
        budget_bands_available: false,
      });
    if (path === '/events') return Promise.resolve({ results: [] });
    const v = onList(path, opts);
    return v instanceof Promise ? v : Promise.resolve(v);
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
const press = async (
  name: string | RegExp,
  role: 'button' | 'link' | 'radio' | 'search' = 'button',
) => {
  await act(async () => {
    fireEvent.press(screen.getByRole(role, { name }));
    await Promise.resolve();
  });
  await flush();
};
const eventsSent = async () => {
  await act(async () => {
    await flushEvents();
  });
  return mockRequest.mock.calls
    .filter(([p]) => p === '/events')
    .flatMap(
      ([, o]) => (o!.body as { events: { name: string; props: Record<string, unknown> }[] }).events,
    );
};

describe('H-30 Discover', () => {
  it('guest: the verified list for all of Gurugram, the trades, and the ordering line', async () => {
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getByRole('header', { name: 'Discover' })).toBeTruthy();
    expect(screen.getByText('Verified professionals in Gurugram')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Area: Anywhere in Gurugram. Change area' }),
    ).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Show all trades' })).toBeTruthy();
    expect(screen.getByText('Only verified professionals appear on Tatva.')).toBeTruthy();
    expect(listCalls()).toEqual([['/professionals', undefined]]);
    expect(mockRequest.mock.calls.some(([p]) => p === '/me/homeowner-profile')).toBe(false);
  });

  it('homeowner: starts at the saved area', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = ref(SECTOR56);
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getByText('Verified professionals in Sector 56')).toBeTruthy();
    expect(listCalls()).toEqual([[`/professionals?locality=${SECTOR56.id}`, undefined]]);
  });

  it('professional: the same list (DISCOVERY-016)', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, active_role: 'professional', roles: ['professional'] },
    };
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(listCalls()).toEqual([['/professionals', undefined]]);
  });

  it('a trade filters the list, sends category_opened with the count, and clears on a second tap', async () => {
    show(<DiscoverScreen />);
    await flush();
    onList = () => list(2, { total: 2 });
    await press('Carpenter');
    expect(listCalls().at(-1)).toEqual([`/professionals?category=${CARPENTER.id}`, undefined]);
    expect(
      screen.getByRole('button', { name: 'Carpenter' }).props.accessibilityState,
    ).toMatchObject({ selected: true });
    const events = await eventsSent();
    expect(events).toEqual([
      expect.objectContaining({
        name: 'category_opened',
        props: { category_id: CARPENTER.id, source_screen_id: 'H-30', result_count: 2 },
      }),
    ]);
    await press('Carpenter');
    expect(listCalls().at(-1)).toEqual(['/professionals', undefined]);
  });

  it('the area sheet changes the list for now, and the heading follows', async () => {
    show(<DiscoverScreen />);
    await flush();
    await press('Area: Anywhere in Gurugram. Change area');
    expect(screen.getByText('Choose an area')).toBeTruthy();
    await press('Sector 54', 'radio');
    expect(screen.getByText('Verified professionals in Sector 54')).toBeTruthy();
    expect(listCalls().at(-1)![0]).toBe(`/professionals?locality=${AREAS[1]!.id}`);
  });

  it('Load more pages by cursor; a failed page keeps the button with its caption', async () => {
    onList = (p) =>
      p.includes('cursor=')
        ? Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'))
        : list(20, { next: 'c1', total: 24 });
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getAllByRole('link')).toHaveLength(20);
    await press('Load more');
    expect(listCalls().at(-1)![0]).toBe('/professionals?cursor=c1');
    expect(screen.getByText("We couldn't load more. Try again.")).toBeTruthy();
    onList = () => list(4, { first: 20 });
    await press('Load more');
    expect(screen.getAllByRole('link')).toHaveLength(24);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('zero for a trade in an area: related trades, Search all of Gurugram and Clear filters', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = ref(AREAS[3]!);
    onList = (p) =>
      p.includes('category=') && p.includes('locality=')
        ? list(0, {
            suggestions: {
              related_categories: [{ ...ref(TRADES[0]!), count: 3 }],
              all_gurugram: { count: 12 },
            },
          })
        : list(3);
    show(<DiscoverScreen />);
    await flush();
    await press('Architect');
    expect(
      screen.getByText('No verified Architect professionals in Sushant Lok yet.'),
    ).toBeTruthy();
    expect(screen.getByText('Related trades:')).toBeTruthy();
    await press('Search all of Gurugram (12)');
    expect(listCalls().at(-1)![0]).toBe(`/professionals?category=${TRADES[3]!.id}`);
    expect(screen.getByText('Verified professionals in Gurugram')).toBeTruthy();
  });

  it('empty area: says verification is under way and offers all of Gurugram', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = ref(AREAS[3]!);
    onList = (p) => (p.includes('locality=') ? list(0) : list(3));
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getByText("We're verifying professionals in Sushant Lok.")).toBeTruthy();
    expect(screen.getByText('Nobody in this area has finished verification yet.')).toBeTruthy();
    await press('Show all of Gurugram');
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('thin supply: both people, then a way to widen', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = ref(SECTOR56);
    onList = () => list(2);
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getByText("You've seen both verified professionals in Sector 56.")).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show all of Gurugram' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('first load failed: a region error with Try again', async () => {
    onList = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    show(<DiscoverScreen />);
    await flush();
    expect(screen.getByText("We couldn't load professionals.")).toBeTruthy();
    onList = () => list(3);
    await press('Try again');
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('a failed refresh keeps the cards under a banner', async () => {
    show(<DiscoverScreen />);
    await flush();
    onList = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    await press('Carpenter');
    expect(screen.getByText("We couldn't refresh results.")).toBeTruthy();
    expect(screen.getByText('Showing what we last loaded.')).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('searching too quickly: controls wait for the seconds the API gives', async () => {
    show(<DiscoverScreen />);
    await flush();
    onList = () => Promise.reject(new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 20 }));
    await press('Carpenter');
    expect(
      screen.getByText("You're searching very quickly. Please wait 20 seconds and try again."),
    ).toBeTruthy();
    expect(screen.getByText('You can search again in 20 seconds.')).toBeTruthy();
    expect(
      screen.getByRole('search', { name: 'Search professionals' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(
      screen.getByRole('button', { name: 'Carpenter' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('a saved area that no longer exists is cleared with a notice', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = { id: id(999), slug: 'gone', name: 'Old Sector' };
    onList = (p) =>
      p.includes('locality=')
        ? Promise.reject(
            new ApiError('VALIDATION_FAILED', 400, 'r', {
              fields: [{ path: 'locality', rule: 'unknown_locality' }],
            }),
          )
        : list(3);
    show(<DiscoverScreen />);
    await flush();
    await flush();
    expect(screen.getByText("Some filters weren't valid and were cleared.")).toBeTruthy();
    expect(screen.getByText('Verified professionals in Gurugram')).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('offline: the offline copy with its time, and the controls say why they are off', async () => {
    show(<DiscoverScreen />).unmount();
    await flush();
    onList = () => Promise.reject(new NetworkError('r', false));
    show(<DiscoverScreen />);
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getAllByRole('link')).toHaveLength(3);
    expect(screen.getByText(/^Last updated \d{1,2}:\d{2} (am|pm)$/)).toBeTruthy();
    expect(screen.getAllByText('Search needs a connection.').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: 'Area: Anywhere in Gurugram. Change area' }).props
        .accessibilityState,
    ).toMatchObject({ disabled: true });
  });

  it('the ordering sheet reads the server text', async () => {
    show(<DiscoverScreen />);
    await flush();
    await press('How results are ordered');
    expect(screen.getByText('We show only professionals Tatva has verified.')).toBeTruthy();
    expect(screen.getByText('No one pays to appear higher.')).toBeTruthy();
  });

  it('the search field opens H-31 with ids only, and a card opens the profile', async () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = ref(SECTOR56);
    show(<DiscoverScreen />);
    await flush();
    await press('Search professionals', 'search');
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/discover/results',
      params: { focus: '1', locality: SECTOR56.id },
    });
    fireEvent.press(screen.getByRole('link', { name: 'Pro 1, Carpenter, verified' }));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'pro-1', from: 'H-30' },
    });
  });

  it('the filter button opens the sheet on the page filters; Show opens H-31 already run (D-NG-01)', async () => {
    jest.useFakeTimers();
    mockAuth.state = { kind: 'signed_in', me: ME };
    savedArea = ref(SECTOR56);
    onList = (p) => (p.includes('count_only') ? { count: 4 } : list(3));
    show(<DiscoverScreen />);
    await flush();
    await press('Filters');
    expect(screen.getByRole('button', { name: 'Sector 56', selected: true })).toBeTruthy();
    await press('Carpenter', 'radio');
    await press('5+ years', 'radio');
    await act(async () => {
      jest.advanceTimersByTime(300);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    await press('Show 4 professionals');
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/discover/results',
      params: { run: '1', category: CARPENTER.id, locality: SECTOR56.id, years: '5' },
    });
    jest.useRealTimers();
  });
});

describe('H-31 results and filters', () => {
  const type = (text: string) =>
    act(() => fireEvent.changeText(screen.getByLabelText('Search professionals'), text));
  const submit = async () => {
    await act(async () => {
      fireEvent(screen.getByLabelText('Search professionals'), 'submitEditing');
      await Promise.resolve();
    });
    await flush();
  };

  it('focused and empty: trade chips only; a chip applies the trade', async () => {
    show(<ResultsScreen />);
    await flush();
    expect(screen.getByText('Search by trade')).toBeTruthy();
    expect(listCalls()).toEqual([]);
    await press('Carpenter');
    expect(listCalls()).toEqual([[`/professionals?category=${CARPENTER.id}`, undefined]]);
    expect(screen.getByText('3 verified professionals')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove filter: Carpenter' })).toBeTruthy();
  });

  it('field rules: 2 characters, no digit runs; the text goes only in the POST body', async () => {
    show(<ResultsScreen />);
    await flush();
    type('w');
    expect(screen.getByText('Type at least 2 characters.')).toBeTruthy();
    type('987654');
    expect(screen.getByText('Search by name, trade or service')).toBeTruthy();
    await submit();
    expect(listCalls()).toEqual([]);
    type('Wardrobe ');
    onList = () => list(1);
    await submit();
    expect(listCalls()).toEqual([['/professionals/search', { q: 'wardrobe' }]]);
    expect(screen.getByText('1 verified professional')).toBeTruthy();
    expect(screen.getByText("You've seen the 1 verified professional.")).toBeTruthy();
    expect(JSON.stringify(mockPush.mock.calls)).not.toContain('wardrobe');
  });

  it('carries the trade and area from H-30 as chips', async () => {
    mockParams = { focus: '1', category: CARPENTER.id, locality: SECTOR56.id };
    show(<ResultsScreen />);
    await flush();
    expect(screen.getByRole('button', { name: 'Remove filter: Carpenter' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove filter: Sector 56' })).toBeTruthy();
    type('wardrobe');
    await submit();
    expect(listCalls()).toEqual([
      ['/professionals/search', { q: 'wardrobe', category: CARPENTER.id, locality: [SECTOR56.id] }],
    ]);
  });

  it('opened from the H-30 filter sheet: the list runs at once with every filter as a chip', async () => {
    mockParams = { run: '1', category: CARPENTER.id, locality: SECTOR56.id, years: '5' };
    show(<ResultsScreen />);
    await flush();
    expect(listCalls()).toEqual([
      [`/professionals?category=${CARPENTER.id}&locality=${SECTOR56.id}&years_min=5`, undefined],
    ]);
    expect(screen.getByRole('button', { name: 'Remove filter: 5+ years' })).toBeTruthy();
  });

  it('Z1: no match for the text, with trade chips that apply a trade', async () => {
    onList = (p) =>
      p === '/professionals/search'
        ? list(0, {
            suggestions: {
              related_categories: [{ ...ref(CARPENTER), count: 4 }],
              all_gurugram: null,
            },
          })
        : list(4);
    show(<ResultsScreen />);
    await flush();
    type('kichen cabnet');
    await submit();
    expect(screen.getByText("No professionals match 'kichen cabnet'.")).toBeTruthy();
    expect(
      screen.getByText(
        "Check the spelling or search by trade, like 'carpenter' or 'false ceiling'.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/^0 /)).toBeNull();
    await press('Carpenter');
    expect(listCalls().at(-1)).toEqual([`/professionals?category=${CARPENTER.id}`, undefined]);
  });

  it('the filter sheet counts live, applies, sends filter_applied, and chips remove one by one', async () => {
    jest.useFakeTimers();
    onList = (p) => (p.includes('count_only') ? { count: 6 } : list(6));
    show(<ResultsScreen />);
    await flush();
    await press('Filters');
    await press('Carpenter', 'radio');
    await press('Sector 56');
    await press('5+ years', 'radio');
    await act(async () => {
      jest.advanceTimersByTime(300);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(listCalls().at(-1)![0]).toBe(
      `/professionals?category=${CARPENTER.id}&locality=${SECTOR56.id}&years_min=5&count_only=true`,
    );
    await press('Show 6 professionals');
    expect(screen.getByRole('button', { name: 'Filters, 3 active' })).toBeTruthy();
    expect(screen.getByText('6 verified professionals')).toBeTruthy();
    const events = await eventsSent();
    expect(events.find((e) => e.name === 'filter_applied')?.props).toEqual({
      filter_keys: ['category', 'locality', 'years_min'],
      category_id: CARPENTER.id,
      locality_id: SECTOR56.id,
      years_min: 5,
      result_count: 6,
    });
    await press('Remove filter: 5+ years');
    expect(listCalls().at(-1)![0]).toBe(
      `/professionals?category=${CARPENTER.id}&locality=${SECTOR56.id}`,
    );
    await press('Clear all');
    expect(listCalls().at(-1)![0]).toBe('/professionals');
    jest.useRealTimers();
  });

  it('Z2: filters with no match keep their chips, and Search all of Gurugram drops the areas', async () => {
    mockParams = { category: TRADES[3]!.id, locality: AREAS[3]!.id };
    onList = (p, o) =>
      p.includes('locality=') || (o?.body as { locality?: string[] } | undefined)?.locality
        ? list(0, { suggestions: { related_categories: [], all_gurugram: { count: 12 } } })
        : list(12, { total: 12 });
    show(<ResultsScreen />);
    await flush();
    type('villa');
    await submit();
    expect(screen.getByText('No verified professionals match all of this.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove filter: Sushant Lok' })).toBeTruthy();
    onList = () => list(12, { total: 12 });
    await press('Search all of Gurugram (12)');
    expect(screen.getByText('12 verified professionals')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove filter: Sushant Lok' })).toBeNull();
    expect(screen.getByText("You've seen all 12 verified professionals.")).toBeTruthy();
  });

  it('first search failed, then a failed search keeps the last results', async () => {
    onList = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    show(<ResultsScreen />);
    await flush();
    type('false ceiling');
    await submit();
    expect(screen.getByText("We couldn't run this search.")).toBeTruthy();
    onList = () => list(3);
    await press('Try again');
    expect(screen.getAllByRole('link')).toHaveLength(3);
    onList = () => Promise.reject(new ApiError('INTERNAL_ERROR', 500, 'r'));
    type('wardrobe');
    await submit();
    expect(screen.getByText("We couldn't refresh results. Try again.")).toBeTruthy();
    expect(screen.getAllByRole('link')).toHaveLength(3);
  });

  it('offline: the field is off with its reason; rate limited: the banner waits', async () => {
    show(<ResultsScreen />);
    await flush();
    onList = () => Promise.reject(new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 20 }));
    type('wardrobe');
    await submit();
    expect(
      screen.getByText("You're searching very quickly. Please wait 20 seconds and try again."),
    ).toBeTruthy();
    act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));
    expect(screen.getByText('Search needs a connection.')).toBeTruthy();
    expect(screen.getByLabelText('Search professionals').props.editable).toBe(false);
  });
});

describe('tab sets (D-P8-31)', () => {
  // A re-render (the Messages badge refresh) records the screens again: the set is what counts.
  const visible = () => [
    ...new Set(
      mockTabScreens
        .filter((s) => !('href' in s.options && s.options.href === null))
        .map((s) => String(s.options.title)),
    ),
  ];

  it('professionals see Discover (P8.3-08); Account moves to the header avatar (D4)', () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, active_role: 'professional', roles: ['professional'] },
    };
    show(<TabsLayout />);
    expect(visible()).toEqual(['Home', 'Discover', 'Messages', 'Portfolio']);
  });
  it('homeowners and guests keep theirs', () => {
    mockAuth.state = { kind: 'signed_in', me: ME };
    const first = show(<TabsLayout />);
    expect(visible()).toEqual(['Home', 'Discover', 'Messages', 'Account']);
    first.unmount();
    mockTabScreens.length = 0;
    mockAuth.state = { kind: 'signed_out' };
    show(<TabsLayout />);
    expect(visible()).toEqual(['Discover', 'Sign in']);
  });
});
