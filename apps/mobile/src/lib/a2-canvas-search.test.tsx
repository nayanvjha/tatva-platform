import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { IdeasSearchFilters, type IdeaList, type Me } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { FilterSheet } from '@/components/ideas/FilterSheet';
import { IdeasFeed, browseLabelFor } from '@/components/ideas/IdeasFeed';
import { SearchScreen } from '@/components/ideas/SearchScreen';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { size } from '@/theme';
import { resetAppFlags } from './boards';
import { ideasSearchSession, recentSearches } from './ideas';
import type * as SignInFlowModule from './sign-in-flow';
import { isReturnPath } from './sign-in-flow';

/**
 * Phase 9.2 (A2) C-01 and C-03 frame gaps: T-C01 to T-C04, T-E01 to T-E13 and T-G01. Each test is
 * named after the tatva-canvas frame it proves. Mocks follow ideas-screens.test.tsx.
 */

// Tests live outside src/app so expo-router never treats them as routes.

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, []>();
const mockNavigate = jest.fn<void, unknown[]>();
const mockTabScreens: { name: string; options: Record<string, unknown> }[] = [];
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: () => mockBack(),
      navigate: (...a: unknown[]) => mockNavigate(...a),
      canGoBack: () => true,
    },
    Redirect: ({ href }: { href: string }) => {
      mockReplace(href);
      return null;
    },
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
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
const mockWidth = jest.requireMock<{ default: jest.Mock }>(
  'react-native/Libraries/Utilities/useWindowDimensions',
).default;
const narrow = () => mockWidth.mockReturnValue({ width: 360, height: 780, scale: 3, fontScale: 1 });

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ME: Me = {
  id: uuid(1),
  name: 'Priya Malhotra',
  phone_last2: '42',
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
const mockAuth = { state: { kind: 'signed_in', me: ME } as AuthState, setMe: jest.fn() };
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
const mockStartGated = jest.fn<void, [string, string?]>();
jest.mock('@/lib/sign-in-flow', () => {
  const actual = jest.requireActual<typeof SignInFlowModule>('@/lib/sign-in-flow');
  return {
    ...actual,
    homeFor: () => '/',
    useSignInFlow: () => ({ browsing: true }),
    signInFlow: {
      ...actual.signInFlow,
      startGated: (...a: [string, string?]) => mockStartGated(...a),
    },
  };
});
jest.mock('@/lib/inbox', () => {
  const actual = jest.requireActual<Record<string, unknown>>('@/lib/inbox');
  return { ...actual, useBadgeRefresh: () => undefined, useUnreadBadge: () => 0 };
});

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
let flags = { canvas: false, boards: true };
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockNavigate.mockReset();
  mockFiles.clear();
  mockTabScreens.length = 0;
  resetAppFlags();
  flags = { canvas: false, boards: true };
  mockAuth.state = { kind: 'signed_in', me: ME };
  mockStartGated.mockReset();
  mockWidth.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  routes = {};
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve(flags);
    const hit = Object.keys(routes).find((k) => key === k || key.startsWith(`${k}?`));
    if (!hit) return Promise.reject(new Error(`unexpected ${key}`));
    try {
      return Promise.resolve(routes[hit]!(opts));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
});

const fail =
  (err: unknown): Handler =>
  () => {
    throw err;
  };
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
};
const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
async function show(ui: ReactModule.ReactElement) {
  const r = render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );
  goOnline();
  await flush();
  return r;
}

// ---------------------------------------------------------------------------------------------

const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const T0 = '2026-10-25T06:00:00.000Z';
const ideaImage = (n: number) => ({
  file_id: uuid(0xf00 + n),
  display: `https://img.test/${n}/display`,
  thumb: `https://img.test/${n}/thumb`,
  w400: `https://img.test/${n}/w400`,
  w800: `https://img.test/${n}/w800`,
  width: 800,
  height: 600,
  placeholder_hash: null,
  alt: `Kitchen by Kavya Rao`,
});
const idea = (n: number): IdeaList['data'][number] => ({
  id: uuid(0x200 + n),
  is_sample: false,
  project_id: uuid(0x300),
  project_title: 'Warm kitchen, Sector 56',
  professional: PRO,
  image: ideaImage(n),
  room_type: 'kitchen',
  styles: [],
  caption: null,
  is_main: n === 0,
  pair: null,
  published_at: T0,
});
const page = (
  data: IdeaList['data'],
  over: Partial<IdeaList> = {},
  meta: Partial<IdeaList['meta']> = {},
): IdeaList => ({
  data,
  next_cursor: null,
  meta: { thin_supply: false, styles_active: false, scope: null, widened: false, ...meta },
  ...over,
});
const ideasCalls = () =>
  mockRequest.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/ideas'));

const searchResult = (
  data: IdeaList['data'],
  meta: Partial<{
    result_count: number;
    residual: string;
    interpreted: { kind: string; slug: string; label: string; source: string }[];
  }> = {},
  next: string | null = null,
) => ({
  data,
  next_cursor: next,
  meta: {
    thin_supply: false,
    styles_active: false,
    interpreted: [],
    residual: '',
    result_count: data.length,
    truncated: false,
    ...meta,
  },
});

const postCalls = () =>
  mockRequest.mock.calls.filter((c) => c[0] === '/ideas/search' && c[1]?.method === 'POST');
const lastPath = () => String(mockRequest.mock.calls.at(-1)?.[0]);
const many = (n: number) => Array.from({ length: n }, (_, i) => idea(i));
const typeAndSubmit = async (text: string) => {
  fireEvent.changeText(screen.getAllByLabelText('Search ideas').at(-1)!, text);
  fireEvent(screen.getAllByLabelText('Search ideas').at(-1)!, 'submitEditing');
  await flush();
};
const STYLES = [
  { id: uuid(0x701), slug: 'warm-modern', name: 'Warm modern', descriptor: null },
  { id: uuid(0x702), slug: 'japandi', name: 'Japandi', descriptor: null },
  { id: uuid(0x703), slug: 'minimal', name: 'Minimal', descriptor: null },
];
const TRADES = [
  {
    id: uuid(0x801),
    slug: 'modular',
    name: 'Modular kitchens',
    description: null,
    sort_order: 1,
    requires_registration: null,
    version: 1,
  },
  {
    id: uuid(0x802),
    slug: 'architect',
    name: 'Architect',
    description: null,
    sort_order: 2,
    requires_registration: 'coa',
    version: 1,
  },
];
const AREAS = [56, 57, 45, 46, 47, 48].map((n, i) => ({
  id: uuid(0x900 + i),
  slug: `sector-${n}`,
  name: `Sector ${n}`,
  zone: null,
  sort_order: i,
}));
const taxonomy = () => {
  routes['GET /taxonomy/styles'] = () => ({ data: STYLES });
  routes['GET /taxonomy/categories'] = () => ({ data: TRADES });
  routes['GET /locations'] = () => ({ data: AREAS });
};
const advance = async (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
};
const selected = (el: unknown) =>
  expect(el).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
const notSelected = (el: unknown) =>
  expect(el).toHaveProp('accessibilityState', expect.objectContaining({ selected: false }));

afterEach(() => {
  act(() => ideasSearchSession.set(null));
  recentSearches.clear();
});

// ---------------------------------------------------------------------------------------------
// C-01

describe('C-01 Canvas home (A2 9.2)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
  });
  /** First page with a cursor; the next page answers through `next`. */
  const paged = (next: () => unknown) => {
    routes['GET /ideas'] = () =>
      lastPath().includes('cursor=') ? next() : page([idea(0), idea(1)], { next_cursor: 'c1' });
  };

  it('C-01 / Next page loading / 390: "Loading more ideas" once the page takes over a second', async () => {
    jest.useFakeTimers();
    try {
      let resolve: (v: IdeaList) => void = () => undefined;
      paged(() => new Promise<IdeaList>((r) => (resolve = r)));
      await show(<IdeasFeed />);
      fireEvent(screen.getByLabelText('Ideas'), 'endReached');
      await advance(500);
      expect(screen.queryByText('Loading more ideas')).toBeNull();
      await advance(600);
      expect(screen.getByText('Loading more ideas')).toBeTruthy();
      // The tiles already shown stay while it loads.
      expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
      act(() => resolve(page([idea(2)])));
      await flush();
      expect(screen.queryByText('Loading more ideas')).toBeNull();
      expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('C-01 / Next page failed / 390: "Couldn\'t load more ideas." and Try again asks for that page only', async () => {
    let fails = true;
    paged(() => {
      if (fails) throw new ApiError('INTERNAL_ERROR', 500, 'r');
      return page([idea(2)]);
    });
    await show(<IdeasFeed />);
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    await flush();
    expect(screen.getByText("Couldn't load more ideas.")).toBeTruthy();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
    const firstPages = ideasCalls().filter((p) => p === '/ideas?limit=20').length;
    fails = false;
    fireEvent.press(screen.getByLabelText('Try again'));
    await flush();
    // The same page again, never the feed from the top.
    expect(ideasCalls().filter((p) => p === '/ideas?limit=20')).toHaveLength(firstPages);
    expect(ideasCalls().filter((p) => p.includes('cursor=c1'))).toHaveLength(2);
    expect(screen.queryByText("Couldn't load more ideas.")).toBeNull();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(3);
  });

  it('C-01 / Next page failed / 390: offline keeps its own row', async () => {
    paged(() => {
      throw new NetworkError('r', false);
    });
    await show(<IdeasFeed />);
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    await flush();
    expect(screen.getByText("You're offline. Connect to see more.")).toBeTruthy();
    expect(screen.queryByText("Couldn't load more ideas.")).toBeNull();
  });

  it('C-01 / Chip selected, Bedroom / 390: the end reads "Browse professionals for bedrooms"', async () => {
    routes['GET /ideas'] = () => page([{ ...idea(0), room_type: 'bedroom' }]);
    await show(<IdeasFeed />);
    expect(screen.getByLabelText('Browse professionals')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Bedroom'));
    await flush();
    expect(screen.getByText("You've seen every Bedroom idea so far.")).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Browse professionals for bedrooms'));
    expect(mockPush).toHaveBeenCalledWith('/discover/results');
    expect(screen.getByLabelText('Clear filters')).toBeTruthy();
    expect(browseLabelFor('balcony')).toBe('Browse professionals for balconies');
    expect(browseLabelFor('living')).toBe('Browse professionals for living rooms');
  });

  it('C-01 / Filtered, no ideas / 390: search-x icon, Clear filters and Browse professionals side by side', async () => {
    ideasSearchSession.set({ q: '', filters: { room: ['pooja'] }, chips: [], residual: '' });
    routes['GET /ideas'] = () => page([]);
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing ideas with 1 filter')).toBeTruthy();
    expect(screen.getByText('No ideas match these filters yet.')).toBeTruthy();
    expect(screen.getByTestId('empty-feed-icon', { includeHiddenElements: true })).toBeTruthy();
    const row = screen.getByTestId('empty-feed-actions');
    expect(row).toHaveStyle({ flexDirection: 'row' });
    expect(within(row).getByLabelText('Clear filters')).toBeTruthy();
    expect(within(row).getByLabelText('Browse professionals')).toBeTruthy();
  });

  it('C-01 / Narrow, stacked buttons / 360: the arch shrinks and both pills stack full width below', async () => {
    narrow();
    flags = Object.assign({ canvas: true, boards: true }, { ai: true });
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed hero />);
    expect(screen.getByTestId('canvas-hero-arch')).toHaveStyle({ width: 112, height: 150 });
    const actions = screen.getByTestId('canvas-hero-actions');
    // Below the hero row, with the page gutter of its own.
    expect(actions).toHaveStyle({ paddingHorizontal: size.gutter });
    expect(within(actions).getByLabelText('Design with Tatva AI')).toBeTruthy();
    expect(within(actions).getByLabelText('Create a board')).toBeTruthy();
    expect(within(screen.getByTestId('canvas-hero')).getByTestId('canvas-hero-actions')).toBe(
      actions,
    );
  });

  it('Guest, C-01 hero: Create a board asks to sign in with "Sign in to make a board" and returns to Canvas', async () => {
    mockAuth.state = { kind: 'signed_out' };
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed hero />);
    fireEvent.press(screen.getByLabelText('Create a board'));
    expect(mockStartGated).toHaveBeenCalledWith('Sign in to make a board', '/canvas');
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    expect(mockPush).not.toHaveBeenCalledWith('/boards/new');
  });

  it('Guest, C-01 hero: /canvas is an allowed return path, nothing under it is', () => {
    expect(isReturnPath('/canvas')).toBe(true);
    expect(isReturnPath('/canvas/search')).toBe(false);
    expect(isReturnPath('/canvasx')).toBe(false);
    expect(isReturnPath('https://example.com/canvas')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// C-03 focus page

describe('C-03 focus page (A2 9.2)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    routes['GET /taxonomy/styles'] = () => ({ data: STYLES });
  });

  it('C-03 / Focus, empty / 390: the groups read "Rooms" and "Styles"', async () => {
    await show(<SearchScreen />);
    expect(screen.getByText('Rooms')).toBeTruthy();
    expect(screen.getByText('Styles')).toBeTruthy();
    expect(screen.queryByText('Room')).toBeNull();
    expect(screen.queryByText('Style')).toBeNull();
  });

  it('C-03 / Narrow / 360: the suggestion chips wrap', async () => {
    narrow();
    await show(<SearchScreen />);
    expect(screen.getByText('Rooms')).toBeTruthy();
    expect(screen.getByLabelText('Rooms')).toHaveStyle({ flexWrap: 'wrap' });
    expect(screen.getByLabelText('Styles')).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('C-03 / Long number refused / 390: an error with an icon and the alert role, same words', async () => {
    await show(<SearchScreen />);
    await typeAndSubmit('wardrobe 120456');
    const alerts = screen.UNSAFE_root.findAll(
      (x) => typeof x.type === 'string' && x.props.accessibilityRole === 'alert',
    );
    expect(alerts).toHaveLength(1);
    const alert = alerts[0]!;
    expect(
      within(alert).getByText("Search can't include phone numbers or long numbers."),
    ).toBeTruthy();
    expect(postCalls()).toHaveLength(0);
  });

  it('C-03 / Rate limited / 390: the focus page says to wait a minute', async () => {
    routes['POST /ideas/search'] = fail(
      new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 60 }),
    );
    await show(<SearchScreen />);
    await typeAndSubmit('oak');
    expect(
      screen.getByText('Too many searches in a short time. Wait a minute and try again.'),
    ).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('C-03 / Results (every frame) / 390: one POST per submit; a later load asks again', async () => {
    routes['POST /ideas/search'] = () =>
      searchResult([idea(0), idea(1)], { result_count: 2, residual: 'oak' });
    routes['GET /ideas'] = () => page([idea(5)]);
    await show(<SearchScreen />);
    await typeAndSubmit('oak');
    expect(postCalls()).toHaveLength(1);
    // The focus page asks for a whole first page, which C-01 then shows as it is.
    expect(postCalls()[0]![1]!.body).toMatchObject({ q: 'oak', limit: 20 });
    expect(mockBack).toHaveBeenCalled();
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing 2 ideas for oak')).toBeTruthy();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
    expect(postCalls()).toHaveLength(1);
    await show(<IdeasFeed />);
    expect(postCalls()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
// C-03 results on C-01

describe('C-03 results (A2 9.2)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    routes['GET /ideas'] = () => page([idea(9)]);
  });
  const WARM = {
    kind: 'style',
    slug: 'warm-modern',
    label: 'Warm modern',
    source: 'exact',
  } as const;
  const LIVING = { kind: 'room', slug: 'living', label: 'Living', source: 'exact' } as const;

  it('C-03 / Results, interpreted chips / 390: "Showing 3 Living ideas" and "Remove Room: Living"', async () => {
    ideasSearchSession.set({
      q: 'warm modern living',
      filters: {},
      chips: [WARM, LIVING],
      residual: '',
    });
    routes['POST /ideas/search'] = () =>
      searchResult(many(3), { result_count: 3, interpreted: [WARM, LIVING] });
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing 3 Living ideas')).toBeTruthy();
    expect(screen.getByLabelText('Remove Style: Warm modern')).toBeTruthy();
    expect(screen.getByLabelText('Remove Room: Living')).toBeTruthy();
    expect(screen.getByLabelText('Filters, 2 selected')).toBeTruthy();
    expect(screen.getByLabelText('Clear all')).toBeTruthy();
  });

  it('C-03 / Results, text match / 390: "Showing 4 ideas for oak" with no chip row', async () => {
    ideasSearchSession.set({ q: 'oak', filters: {}, chips: [], residual: 'oak' });
    routes['POST /ideas/search'] = () =>
      searchResult(many(4), { result_count: 4, residual: 'oak' });
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing 4 ideas for oak')).toBeTruthy();
    expect(screen.queryByText('Clear search')).toBeNull();
    expect(screen.queryByLabelText('Clear all')).toBeNull();
    expect(screen.getByLabelText('Filters')).toBeTruthy();
  });

  it('C-03 / Results, text match / 390: a truncated count keeps the line without a number', async () => {
    ideasSearchSession.set({ q: 'oak', filters: {}, chips: [], residual: 'oak' });
    routes['POST /ideas/search'] = () => ({
      ...searchResult(many(4), { result_count: 500, residual: 'oak' }),
      meta: { ...searchResult(many(4)).meta, result_count: 500, truncated: true, residual: 'oak' },
    });
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing ideas for oak')).toBeTruthy();
  });

  it('C-03 / Many applied chips / 390: "Showing 2 ideas", chips wrap, "Filters, 6 selected"', async () => {
    const OAK = { kind: 'material', slug: 'oak', label: 'Oak', source: 'exact' } as const;
    ideasSearchSession.set({
      q: 'oak',
      filters: {
        room: ['kitchen'],
        style: ['japandi', 'minimal'],
        category: 'modular',
        locality: ['sector-56', 'sector-57', 'dlf-phase-2'],
        pairs_only: true,
      },
      chips: [OAK],
      residual: '',
      labels: {
        'style:japandi': 'Japandi',
        'style:minimal': 'Minimal',
        'trade:modular': 'Modular',
        'area:sector-56': 'Sector 56',
        'area:sector-57': 'Sector 57',
        'area:dlf-phase-2': 'DLF Phase 2',
      },
    });
    routes['POST /ideas/search'] = () =>
      searchResult(many(2), { result_count: 2, interpreted: [OAK] });
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing 2 ideas')).toBeTruthy();
    expect(screen.getByLabelText('Filters, 6 selected')).toBeTruthy();
    for (const name of [
      'Material: Oak',
      'Room: Kitchen',
      'Style: Japandi',
      'Style: Minimal',
      'Trade: Modular',
      'Area: Sector 56',
      'Area: Sector 57',
      'Area: DLF Phase 2',
      'Before and after',
    ]) {
      expect(screen.getByLabelText(`Remove ${name}`)).toBeTruthy();
    }
    fireEvent.press(screen.getByLabelText('Remove Room: Kitchen'));
    await flush();
    expect(ideasSearchSession.get()?.filters.room).toEqual([]);
  });

  it('C-03 / Searching / 390: the understood chips at once, no number, skeleton tiles after 300 ms', async () => {
    jest.useFakeTimers();
    try {
      const POOJA = { kind: 'room', slug: 'pooja', label: 'Pooja', source: 'synonym' } as const;
      ideasSearchSession.set({ q: 'pooja ghar', filters: {}, chips: [POOJA], residual: '' });
      routes['POST /ideas/search'] = () => new Promise(() => undefined);
      await show(<IdeasFeed />);
      expect(screen.getByText('Showing ideas for pooja ghar')).toBeTruthy();
      expect(screen.getByLabelText('Remove Room: Pooja')).toBeTruthy();
      expect(screen.queryByTestId('masonry-skeleton')).toBeNull();
      await advance(300);
      expect(screen.getByTestId('masonry-skeleton')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('C-03 / No results / 390: "No ideas match \'{q}\' yet." with Clear search and Browse professionals', async () => {
    const BED = { kind: 'room', slug: 'bedroom', label: 'Bedroom', source: 'exact' } as const;
    ideasSearchSession.set({
      q: 'olive green bedroom',
      filters: {},
      chips: [BED],
      residual: 'olive green',
    });
    routes['POST /ideas/search'] = () => searchResult([], { result_count: 0, interpreted: [BED] });
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing ideas for olive green bedroom')).toBeTruthy();
    expect(screen.getByText("No ideas match 'olive green bedroom' yet.")).toBeTruthy();
    expect(
      screen.getByText(
        'We match the words professionals use to describe their work. Try fewer words, or a room or style.',
      ),
    ).toBeTruthy();
    expect(screen.getByTestId('empty-feed-icon', { includeHiddenElements: true })).toBeTruthy();
    const row = screen.getByTestId('empty-feed-actions');
    fireEvent.press(within(row).getByLabelText('Browse professionals'));
    expect(mockPush).toHaveBeenCalledWith('/discover/results');
    fireEvent.press(within(row).getByLabelText('Clear search'));
    await flush();
    expect(ideasSearchSession.get()).toBeNull();
  });

  it('C-03 / Search failed / 390: "We couldn\'t search right now." with Try again, which asks again', async () => {
    ideasSearchSession.set({ q: 'oak', filters: {}, chips: [], residual: 'oak' });
    routes['POST /ideas/search'] = fail(new ApiError('SERVICE_UNAVAILABLE', 503, 'r'));
    await show(<IdeasFeed />);
    expect(screen.getByText("We couldn't search right now.")).toBeTruthy();
    expect(screen.getByText('Try again.')).toBeTruthy();
    expect(screen.getByText('Showing ideas for oak')).toBeTruthy();
    routes['POST /ideas/search'] = () => searchResult([idea(0)], { residual: 'oak' });
    fireEvent.press(screen.getByLabelText('Try again'));
    await flush();
    expect(postCalls()).toHaveLength(2);
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
  });

  it('C-03 / Rate limited / 390: the warning banner in place of the results', async () => {
    ideasSearchSession.set({ q: 'oak', filters: {}, chips: [], residual: 'oak' });
    routes['POST /ideas/search'] = fail(
      new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 60 }),
    );
    await show(<IdeasFeed />);
    expect(
      screen.getByText('Too many searches in a short time. Wait a minute and try again.'),
    ).toBeTruthy();
    expect(screen.queryByText("We couldn't search right now.")).toBeNull();
    expect(screen.getByText('Showing ideas for oak')).toBeTruthy();
  });

  it('C-03 / Invalid filters cleared / 390: "Some filters weren\'t valid and were cleared." over the plain feed', async () => {
    ideasSearchSession.set({
      q: '',
      filters: { style: ['retired-style'] },
      chips: [],
      residual: '',
    });
    routes['GET /ideas'] = () => {
      if (lastPath().includes('style=')) throw new ApiError('VALIDATION_FAILED', 400, 'r');
      return page([idea(0), idea(1)]);
    };
    await show(<IdeasFeed />);
    expect(screen.getByText("Some filters weren't valid and were cleared.")).toBeTruthy();
    expect(ideasSearchSession.get()).toBeNull();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20');
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
  });

  it('C-03 / Offline, cached results / 390: the last results stay; search and filters are disabled', async () => {
    ideasSearchSession.set({ q: 'oak', filters: {}, chips: [], residual: 'oak' });
    routes['POST /ideas/search'] = () =>
      searchResult(many(4), { result_count: 4, residual: 'oak' });
    await show(<IdeasFeed />);
    goOffline();
    await flush();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(4);
    expect(screen.getByText('Showing 4 ideas for oak')).toBeTruthy();
    expect(screen.getByLabelText('Search ideas')).toBeDisabled();
    expect(screen.getByLabelText('Filters')).toBeDisabled();
    expect(screen.getByText('Connect to search.')).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------------------------
// C-03 filter sheet

describe('C-03 filter sheet (A2 9.2)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    jest.useFakeTimers();
    taxonomy();
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  const sheetGroup = (name: 'Styles' | 'Search filters' | 'Rooms') =>
    screen.getAllByLabelText(name).at(-1)!;

  it('C-03 / Sheet, default / 390: Room, Style, Trade and Area with their helpers, and a live count', async () => {
    routes['GET /ideas'] = () => page(many(24));
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await advance(300);
    for (const title of ['Room', 'Style', 'Trade', 'Area', 'Before and after']) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    expect(screen.getByText('Choose up to 2')).toBeTruthy();
    expect(screen.getByText('Choose up to 5')).toBeTruthy();
    expect(screen.getByLabelText('Find an area')).toBeTruthy();
    expect(within(sheetGroup('Styles')).getByLabelText('Japandi')).toBeTruthy();
    expect(screen.getByLabelText('Modular kitchens')).toBeTruthy();
    expect(screen.getByLabelText('Sector 56')).toBeTruthy();
    expect(screen.getByLabelText('Show 24 ideas')).not.toBeDisabled();
  });

  it('033 parity / 390: one group per filter the search contract applies; no Colour or City group', async () => {
    // Screen 033 draws Style, Room, Colour and City. The sheet carries every filter
    // `IdeasSearchFilters` accepts and nothing it cannot apply (P1.5): Colour has no contract
    // field (colour families apply only through saved preferences, `prefs=2`), and City has none
    // either (Area is the nearest). If the contract gains a field, this fails so the chip is added.
    expect(Object.keys(IdeasSearchFilters.shape).sort()).toEqual([
      'category',
      'locality',
      'pairs_only',
      'room',
      'style',
    ]);
    routes['GET /ideas'] = () => page(many(24));
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await advance(300);
    for (const title of ['Room', 'Style', 'Trade', 'Area', 'Before and after']) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    for (const absent of ['Colour', 'Color', 'City']) {
      expect(screen.queryByText(absent)).toBeNull();
    }
  });

  it('C-03 / Sheet, style limit / 390: a third style does not select and the helper warns', async () => {
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await advance(300);
    const style = (n: string) => within(sheetGroup('Styles')).getByLabelText(n);
    fireEvent.press(style('Warm modern'));
    fireEvent.press(style('Japandi'));
    expect(screen.queryByText('You can choose up to 2 styles.')).toBeNull();
    fireEvent.press(style('Minimal'));
    expect(screen.getByText('You can choose up to 2 styles.')).toBeTruthy();
    expect(screen.queryByText('Choose up to 2')).toBeNull();
    notSelected(style('Minimal'));
    expect(style('Minimal')).not.toBeDisabled();
    selected(style('Japandi'));
    // Areas work the same at five.
    for (const n of [56, 57, 45, 46, 47]) fireEvent.press(screen.getByLabelText(`Sector ${n}`));
    expect(screen.queryByText('You can choose up to 5 areas.')).toBeNull();
    fireEvent.press(screen.getByLabelText('Sector 48'));
    expect(screen.getByText('You can choose up to 5 areas.')).toBeTruthy();
    notSelected(screen.getByLabelText('Sector 48'));
    // Taking one away clears the warning.
    fireEvent.press(screen.getByLabelText('Sector 56'));
    expect(screen.queryByText('You can choose up to 5 areas.')).toBeNull();
  });

  it('C-03 / Sheet, counting / 390: "Counting ideas", disabled, while the count is on its way', async () => {
    routes['GET /ideas'] = () =>
      lastPath().includes('limit=50') ? new Promise(() => undefined) : page([idea(0)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await advance(300);
    expect(screen.getByLabelText('Counting ideas')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ busy: true, disabled: true }),
    );
    expect(screen.queryByText(/^Show /)).toBeNull();
  });

  it('C-03 / Sheet, count failed / 390: "Show ideas" still applies', async () => {
    routes['GET /ideas'] = () => {
      if (lastPath().includes('limit=50')) throw new ApiError('INTERNAL_ERROR', 500, 'r');
      return page([idea(0)]);
    };
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await advance(300);
    fireEvent.press(within(sheetGroup('Rooms')).getByLabelText('Kitchen'));
    await advance(300);
    const button = screen.getByLabelText('Show ideas');
    expect(button).not.toBeDisabled();
    fireEvent.press(button);
    await flush();
    expect(ideasSearchSession.get()).toMatchObject({ q: '', filters: { room: ['kitchen'] } });
  });

  it('C-03 / Sheet, offline / 390: the offline banner, "Connect to search." and a disabled "Show {n} ideas"', async () => {
    routes['GET /ideas'] = () => page(many(3));
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await advance(300);
    expect(screen.getByLabelText('Show 3 ideas')).not.toBeDisabled();
    goOffline();
    await flush();
    expect(screen.getByText("You're offline")).toBeTruthy();
    expect(screen.getAllByText('Connect to search.').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Show 3 ideas')).toBeDisabled();
    expect(within(sheetGroup('Rooms')).getByLabelText('Kitchen')).toBeDisabled();
  });

  it('C-03 / Sheet, offline / 390: opened offline it names the count C-01 already has', async () => {
    await show(
      <FilterSheet
        q=""
        initial={{}}
        offline
        knownCount={24}
        onClose={() => undefined}
        onApply={() => undefined}
      />,
    );
    expect(screen.getByText("You're offline")).toBeTruthy();
    expect(screen.getByLabelText('Show 24 ideas')).toBeDisabled();
  });
});
