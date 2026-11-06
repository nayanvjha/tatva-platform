import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import {
  CLIENT_EVENT_PROPS,
  type Chip,
  type LibraryDesign,
  type ProfessionalCard,
  type StudioDesign,
  type StudioFeedItem,
  type StudioFindDesigns,
  type StudioFindPeople,
  type Idea,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import StudioCategoryRoute from '@/app/studio/category/[slug]';
import { ToastProvider } from '@/components/Overlays';
import { CategoryPage } from '@/components/studio/CategoryPage';
import { StudioSearchScreen } from '@/components/studio/StudioSearchScreen';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { resetDiscoveryCache } from './discovery';
import { ROUTE_SCREENS } from './screen-ids';
import { resetStudioStatus, studioFindBody } from './studio';

/**
 * Track C Part 4 (TC-4b) in the app, phase TC4.5 (D-TC-61, D-TC-64, D-TC-65 to D-TC-69, D-TC-71,
 * D-TC-72): ST-03 on `POST /studio/find` with the chip row, suggestions, popular and related chips,
 * the Designs and People tabs and the facet sheet; ST-04 the category page and its link. Jest
 * only: the app is never run on the laptop or a simulator.
 */

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockTrack = jest.fn<void, [string, Record<string, unknown>, string?]>();
// TC-15: ST-03 reads the signed-in state for "Real projects only"; these cases run as a guest.
jest.mock('@/lib/auth', () => ({ useAuth: () => ({ state: { kind: 'guest' } }) }));
jest.mock('@/lib/analytics', () => ({
  track: (name: string, props: Record<string, unknown>, screenId?: string) =>
    mockTrack(name, props, screenId),
  trackErrorShown: () => undefined,
  useScreenViewed: () => undefined,
}));

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      setParams: jest.fn(),
      navigate: jest.fn(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
  };
});

jest.mock('expo-file-system', () => ({
  Paths: { cache: {}, document: {} },
  File: class {
    get exists() {
      return false;
    }
    create() {}
    write() {}
    text() {
      return Promise.resolve('');
    }
    delete() {}
  },
  Directory: class {
    get exists() {
      return true;
    }
    create() {}
  },
}));

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };
const goOnline = () =>
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
const goOffline = () =>
  act(() => netinfo().__emit({ isConnected: false, isInternetReachable: false }));

type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
let finds: Record<string, unknown>[] = [];
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockTrack.mockReset();
  mockParams = {};
  resetAppFlags();
  resetDiscoveryCache();
  resetStudioStatus();
  routes = {};
  finds = [];
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve({ canvas: true, boards: false });
    if (path === '/studio/status') return Promise.resolve({ enabled: true });
    if (key === 'POST /studio/find') finds.push(opts?.body as Record<string, unknown>);
    const hit = Object.keys(routes).find((k) => key === k || key.startsWith(`${k}?`));
    if (!hit) return Promise.reject(new ApiError('NOT_FOUND', 404, 'r'));
    try {
      const out = routes[hit]!(opts);
      return out instanceof Promise ? out : Promise.resolve(out);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
});
afterEach(() => {
  jest.useRealTimers();
});

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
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
const sent = (name: keyof typeof CLIENT_EVENT_PROPS) =>
  mockTrack.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => CLIENT_EVENT_PROPS[name].parse(c[1]) as Record<string, unknown>);
const paths = () => mockRequest.mock.calls.map((c) => c[0]);
const calls = (prefix: string) => paths().filter((p) => p.startsWith(prefix));

// ---------------------------------------------------------------------------------------------

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const T0 = '2026-11-01T06:00:00.000Z';
const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const image = (n: number) => ({
  file_id: uuid(0xf00 + n),
  display: `https://img.test/${n}/display`,
  thumb: null,
  w400: `https://img.test/${n}/w400`,
  w800: `https://img.test/${n}/w800`,
  width: 800,
  height: 600,
  placeholder_hash: null,
  alt: 'Living room by Kavya Rao',
});
const idea = (n: number): Idea => ({
  id: uuid(0x200 + n),
  project_id: uuid(0x300),
  project_title: 'Courtyard home',
  professional: PRO,
  image: image(n),
  room_type: 'living',
  styles: [],
  caption: null,
  is_main: n === 0,
  pair: null,
  published_at: T0,
  is_sample: false,
});
const design = (n: number, over: Partial<StudioDesign> = {}): StudioDesign => ({
  id: uuid(0x700 + n),
  title: `Design number ${n}`,
  summary: 'Lime plaster walls and a low teak console.',
  category: { slug: 'living-rooms', name: 'Living rooms' },
  is_seed: false,
  published_at: T0,
  idea: idea(n),
  ...over,
});
const library = (n: number): LibraryDesign => ({
  id: uuid(0x900 + n),
  title: `Library design ${n}`,
  summary: 'Brass bells against lime plaster.',
  category: { slug: 'pooja-corners', name: 'Pooja corners' },
  is_seed: false,
  published_at: T0,
  label: 'tatva_editorial',
  source_name: 'Tatva editorial',
  attribution: { text: 'Photo for Tatva', url: null },
  room: 'pooja',
  image: image(0x50 + n),
});
const ideaItem = (d: StudioDesign): StudioFeedItem => ({ kind: 'idea_design', design: d });
const libItem = (d: LibraryDesign): StudioFeedItem => ({ kind: 'library_design', design: d });

const chip = (kind: Chip['kind'], slug: string, label: string): Chip => ({
  kind,
  slug,
  label,
  source: 'exact',
});
const MODERN = chip('style', 'modern', 'Modern');
const LIVING = chip('room', 'living', 'Living room');
const BEIGE = chip('colour_family', 'beige', 'Beige');
const JAPANDI = chip('style', 'japandi', 'Japandi');

const designs = (
  data: StudioFeedItem[],
  over: Partial<StudioFindDesigns['meta']> = {},
  next_cursor: string | null = null,
): StudioFindDesigns => ({
  scope: 'designs',
  data,
  next_cursor,
  meta: {
    interpreted: [],
    residual: '',
    result_count: data.length,
    truncated: false,
    dropped_count: 0,
    ...over,
  },
});
const card = (n: number, over: Partial<ProfessionalCard> = {}): ProfessionalCard => ({
  id: uuid(0x500 + n),
  slug: `studio-${n}`,
  display_name: `Asha Menon ${n}`,
  business_name: `Menon Design Studio ${n}`,
  primary_category: { id: uuid(0x600), slug: 'interior-designer', name: 'Interior designer' },
  categories: [{ id: uuid(0x600), slug: 'interior-designer', name: 'Interior designer' }],
  localities: [{ id: uuid(0x610), slug: 'indiranagar', name: 'Indiranagar' }],
  years_experience: 8,
  cover: null,
  verified_at: T0,
  first_reply_median_s: null,
  is_sample: false,
  ...over,
});
const CATEGORIES = {
  data: [
    { slug: 'living-rooms', name: 'Living rooms', descriptor: null },
    { slug: 'bedrooms', name: 'Bedrooms', descriptor: null },
  ],
};

/** The find route answers from the body it was sent. */
const findWith = (fn: (body: Record<string, unknown>) => unknown) => {
  routes['POST /studio/find'] = (o) => fn(o?.body as Record<string, unknown>);
};
const field = () => screen.getByLabelText(/^Search designs/);
const type = (text: string) => fireEvent.changeText(field(), text);
const submit = async () => {
  fireEvent(field(), 'submitEditing');
  await flush();
};
const stdRoutes = () => {
  routes['GET /studio/categories'] = () => CATEGORIES;
  routes['GET /studio/search/popular'] = () => ({ data: [] });
};
/** "modern living room arch": Style and Room chips, "arch" left in the field. */
const firstSearch = () =>
  findWith((b) => {
    const sentChips = (b.chips as Chip[] | undefined) ?? [];
    const keys = sentChips.map((c) => `${c.kind}:${c.slug}`);
    const interpreted = [
      ...(b.q === 'modern living room arch' ? [MODERN, LIVING] : []),
      ...[MODERN, LIVING, BEIGE, JAPANDI].filter((c) => keys.includes(`${c.kind}:${c.slug}`)),
    ].filter((c, i, all) => all.findIndex((x) => x.slug === c.slug) === i);
    return designs([ideaItem(design(1))], {
      interpreted,
      residual: b.q ? 'arch' : '',
    });
  });

// ---------------------------------------------------------------------------------------------

describe('ST-03 chips (D-TC-61)', () => {
  beforeEach(stdRoutes);

  it('a search fills the chip row above the field and keeps the leftover words editable', async () => {
    firstSearch();
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    expect(finds).toEqual([{ q: 'modern living room arch', scope: 'designs', limit: 20 }]);
    expect(screen.getByRole('button', { name: 'Style, Modern, remove' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Room, Living room, remove' })).toBeTruthy();
    expect(screen.getByDisplayValue('arch')).toBeTruthy();
    // The field announces how many chips the search holds.
    expect(screen.getByLabelText('Search designs, 2 chips')).toBeTruthy();
    // The row scrolls sideways.
    expect(screen.getByTestId('studio-chip-row').props.horizontal).toBe(true);
  });

  it('removing a chip searches again from the first page without it', async () => {
    firstSearch();
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    fireEvent.press(screen.getByRole('button', { name: 'Style, Modern, remove' }));
    await flush();
    expect(finds[1]).toEqual({
      q: 'arch',
      chips: [{ kind: 'room', slug: 'living' }],
      scope: 'designs',
      limit: 20,
    });
    expect(finds[1]).not.toHaveProperty('cursor');
    expect(screen.queryByRole('button', { name: 'Style, Modern, remove' })).toBeNull();
  });

  it('"Clear all" empties the row and returns to the popular chips', async () => {
    firstSearch();
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    type('');
    fireEvent.press(screen.getByRole('button', { name: 'Clear all' }));
    await flush();
    expect(screen.queryByTestId('studio-chip-row')).toBeNull();
    expect(screen.getByLabelText('Search designs')).toBeTruthy();
    expect(finds).toHaveLength(1);
  });

  it('removing the last chip with under 2 letters shows the feed, not an error', async () => {
    firstSearch();
    routes['GET /studio/feed'] = () => ({ data: [ideaItem(design(5))], next_cursor: null });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    type('a');
    fireEvent.press(screen.getByRole('button', { name: 'Style, Modern, remove' }));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Room, Living room, remove' }));
    await flush();
    expect(calls('/studio/feed?')).toEqual(['/studio/feed?limit=20']);
    expect(screen.getByLabelText('Designs')).toBeTruthy();
    expect(screen.getByLabelText(/^Design number 5, by Kavya R\./)).toBeTruthy();
    expect(screen.queryByText("We couldn't search right now.")).toBeNull();
  });

  it("with a category set, the last chip out shows that category's feed", async () => {
    firstSearch();
    routes['GET /studio/feed'] = () => ({ data: [ideaItem(design(6))], next_cursor: null });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    fireEvent.press(screen.getAllByRole('button', { name: 'Bedrooms' })[0]!);
    await flush();
    type('');
    fireEvent.press(screen.getByRole('button', { name: 'Style, Modern, remove' }));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Room, Living room, remove' }));
    await flush();
    expect(calls('/studio/feed?')).toEqual(['/studio/feed?limit=20&category=bedrooms']);
    expect(screen.getByLabelText('Designs for Bedrooms')).toBeTruthy();
  });

  it('the body sends chips as kind and slug only', () => {
    expect(studioFindBody({ q: 'teak', chips: [BEIGE], category: null, scope: 'designs' })).toEqual(
      {
        q: 'teak',
        chips: [{ kind: 'colour_family', slug: 'beige' }],
        scope: 'designs',
        limit: 20,
      },
    );
  });
});

describe('ST-03 suggestions (D-TC-65, D-TC-72)', () => {
  beforeEach(stdRoutes);
  const ROWS = Array.from({ length: 10 }, (_, i) => ({
    kind: 'colour_family' as const,
    slug: i === 0 ? 'beige' : `beige-${i}`,
    label: i === 0 ? 'Beige' : `Beige ${i}`,
  }));

  it('asks 250 ms after the last key, never on every key, with a 3-row skeleton meanwhile', async () => {
    jest.useFakeTimers();
    routes['GET /studio/search/suggest'] = () => ({ data: ROWS.slice(0, 2) });
    await show(<StudioSearchScreen />);
    type('b');
    act(() => jest.advanceTimersByTime(100));
    type('be');
    act(() => jest.advanceTimersByTime(100));
    type('bei');
    expect(
      screen.getAllByTestId('suggestion-skeleton', { includeHiddenElements: true }),
    ).toHaveLength(3);
    act(() => jest.advanceTimersByTime(249));
    expect(calls('/studio/search/suggest')).toHaveLength(0);
    act(() => jest.advanceTimersByTime(1));
    await flush();
    expect(calls('/studio/search/suggest')).toEqual(['/studio/search/suggest?q=bei']);
    // Suggestions are a list for screen readers.
    expect(screen.getByLabelText('Suggestions').props.accessibilityRole).toBe('list');
  });

  it('shows at most 8 rows', async () => {
    jest.useFakeTimers();
    routes['GET /studio/search/suggest'] = () => ({ data: ROWS });
    await show(<StudioSearchScreen />);
    type('bei');
    act(() => jest.advanceTimersByTime(250));
    await flush();
    const list = screen.getByLabelText('Suggestions');
    expect(within(list).getAllByRole('button')).toHaveLength(8);
  });

  it('choosing a suggestion adds its chip, searches from the first page and sends its position', async () => {
    jest.useFakeTimers();
    firstSearch();
    routes['GET /studio/search/suggest'] = () => ({ data: ROWS.slice(0, 2) });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    act(() => jest.advanceTimersByTime(250));
    await submit();
    type('arch bei');
    act(() => jest.advanceTimersByTime(250));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Beige, Colour' }));
    await flush();
    expect(finds[1]).toEqual({
      q: 'arch',
      chips: [
        { kind: 'style', slug: 'modern' },
        { kind: 'room', slug: 'living' },
        { kind: 'colour_family', slug: 'beige' },
      ],
      scope: 'designs',
      limit: 20,
    });
    expect(screen.getByRole('button', { name: 'Colour, Beige, remove' })).toBeTruthy();
    expect(sent('studio_suggest_used')).toEqual([{ position: 0 }]);
  });

  it('a Studio category suggestion sets the category, not a chip', async () => {
    jest.useFakeTimers();
    firstSearch();
    routes['GET /studio/search/suggest'] = () => ({
      data: [{ kind: 'studio_category', slug: 'bedrooms', label: 'Bedrooms' }],
    });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    type('arch bed');
    act(() => jest.advanceTimersByTime(250));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Bedrooms, Category' }));
    await flush();
    expect(finds[1]).toMatchObject({ q: 'arch', category: 'bedrooms' });
    expect(sent('studio_suggest_used')).toEqual([{ position: 0 }]);
  });

  it('digits never reach the suggest link, and offline hides suggestions', async () => {
    jest.useFakeTimers();
    routes['GET /studio/search/suggest'] = () => ({ data: ROWS.slice(0, 2) });
    await show(<StudioSearchScreen />);
    type('98765');
    act(() => jest.advanceTimersByTime(500));
    await flush();
    expect(calls('/studio/search/suggest')).toHaveLength(0);
    type('bei');
    goOffline();
    act(() => jest.advanceTimersByTime(500));
    await flush();
    expect(calls('/studio/search/suggest')).toHaveLength(0);
    expect(screen.queryByLabelText('Suggestions')).toBeNull();
    expect(
      screen.queryAllByTestId('suggestion-skeleton', { includeHiddenElements: true }),
    ).toHaveLength(0);
  });
});

describe('ST-03 popular and related chips (D-TC-66, D-TC-67)', () => {
  beforeEach(() => {
    routes['GET /studio/categories'] = () => CATEGORIES;
  });

  it('popular chips sit under the empty field; choosing one searches and sends its position', async () => {
    routes['GET /studio/search/popular'] = () => ({ data: [JAPANDI, BEIGE] });
    findWith(() => designs([ideaItem(design(1))], { interpreted: [BEIGE] }));
    await show(<StudioSearchScreen />);
    expect(screen.getByText('Popular searches')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Beige' }));
    await flush();
    expect(finds).toEqual([
      { chips: [{ kind: 'colour_family', slug: 'beige' }], scope: 'designs', limit: 20 },
    ]);
    expect(sent('studio_popular_used')).toEqual([{ position: 1 }]);
  });

  it('the popular row is hidden while loading, when empty and on a failure', async () => {
    routes['GET /studio/search/popular'] = () => new Promise(() => undefined);
    const r = await show(<StudioSearchScreen />);
    expect(screen.queryByTestId('studio-popular')).toBeNull();
    r.unmount();
    routes['GET /studio/search/popular'] = () => ({ data: [] });
    const r2 = await show(<StudioSearchScreen />);
    expect(screen.queryByTestId('studio-popular')).toBeNull();
    r2.unmount();
    delete routes['GET /studio/search/popular'];
    await show(<StudioSearchScreen />);
    expect(screen.queryByTestId('studio-popular')).toBeNull();
  });

  it('related chips show under the count line; choosing one sends its position', async () => {
    routes['GET /studio/search/popular'] = () => ({ data: [] });
    firstSearch();
    routes['GET /studio/search/related'] = () => ({ data: [BEIGE] });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    expect(calls('/studio/search/related')).toEqual([
      '/studio/search/related?chips=style%3Amodern&chips=room%3Aliving',
    ]);
    expect(screen.getByText('Related searches')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Beige' }));
    await flush();
    expect(finds[1]).toMatchObject({
      chips: [
        { kind: 'style', slug: 'modern' },
        { kind: 'room', slug: 'living' },
        { kind: 'colour_family', slug: 'beige' },
      ],
    });
    expect(sent('studio_related_used')).toEqual([{ position: 0 }]);
  });

  it('the related row is hidden when empty and on any answer but 200', async () => {
    routes['GET /studio/search/popular'] = () => ({ data: [] });
    firstSearch();
    routes['GET /studio/search/related'] = () => ({ data: [] });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    expect(screen.queryByText('Related searches')).toBeNull();
    routes['GET /studio/search/related'] = () => {
      throw new ApiError('VALIDATION_FAILED', 400, 'r');
    };
    fireEvent.press(screen.getByRole('button', { name: 'Style, Modern, remove' }));
    await flush();
    expect(screen.queryByText('Related searches')).toBeNull();
  });
});

describe('ST-03 results: kinds and the People tab (D-TC-63, D-TC-64)', () => {
  beforeEach(stdRoutes);

  it('an idea design opens ST-02 and a library design opens its own route with its kind tag', async () => {
    findWith(() => designs([ideaItem(design(1)), libItem(library(2))], { residual: 'teak' }));
    await show(<StudioSearchScreen />);
    type('brass teak');
    await submit();
    expect(screen.getAllByText('Tatva editorial').length).toBeGreaterThan(0);
    fireEvent.press(screen.getByLabelText(/^Design number 1, by Kavya R\./));
    fireEvent.press(screen.getByLabelText(/^Library design 2, from Tatva editorial/));
    expect(mockPush.mock.calls).toEqual([
      [`/studio/${design(1).id}`],
      [`/studio/library/${library(2).id}`],
    ]);
    expect(sent('studio_design_opened')).toEqual([
      { design_id: design(1).id, from: 'search' },
      { design_id: library(2).id, from: 'search' },
    ]);
  });

  it('Designs and People are tabs; People shows verified professionals with no Follow button', async () => {
    findWith((b): StudioFindDesigns | StudioFindPeople =>
      b.scope === 'people'
        ? { scope: 'people', data: [card(1), card(2, { is_sample: true })], next_cursor: null }
        : designs([ideaItem(design(1))], { residual: 'menon' }),
    );
    await show(<StudioSearchScreen />);
    type('menon');
    await submit();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByRole('tab', { name: 'Designs' }).props.accessibilityState).toEqual({
      selected: true,
    });
    fireEvent.press(screen.getByRole('tab', { name: 'People' }));
    await flush();
    expect(finds[1]).toEqual({ q: 'menon', scope: 'people', limit: 20 });
    expect(screen.getByText('Menon Design Studio 1')).toBeTruthy();
    expect(
      screen.getByLabelText('Menon Design Studio 2, Interior designer, verified, sample'),
    ).toBeTruthy();
    expect(screen.getAllByText('Verified')).toHaveLength(2);
    expect(screen.getAllByText('Sample')).toHaveLength(1);
    expect(screen.queryByText(/follow/i)).toBeNull();
    fireEvent.press(screen.getByText('Menon Design Studio 2'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/professionals/[slug]',
      params: { slug: 'studio-2' },
    });
    expect(sent('studio_people_opened')).toEqual([{ position: 1 }]);
    expect(sent('studio_search_submitted')).toEqual([
      { chip_count: 0, text_length: 5, scope: 'designs' },
      { chip_count: 0, text_length: 5, scope: 'people' },
    ]);
  });

  it('the People empty state names business names, with no call when no words are left', async () => {
    firstSearch();
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    type('');
    fireEvent.press(screen.getByRole('tab', { name: 'People' }));
    await flush();
    expect(finds).toHaveLength(1);
    expect(screen.getByText('Search by business name')).toBeTruthy();
    expect(screen.queryByText(/follow/i)).toBeNull();
  });

  it('a rate limit shows its banner and keeps the words', async () => {
    findWith(() => {
      throw new ApiError('RATE_LIMITED', 429, 'r');
    });
    await show(<StudioSearchScreen />);
    type('teak');
    await submit();
    expect(screen.getByText('Too many searches')).toBeTruthy();
    expect(screen.getByDisplayValue('teak')).toBeTruthy();
  });

  it('offline keeps the results it has', async () => {
    firstSearch();
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    goOffline();
    await flush();
    expect(screen.getByText('Connect to search.')).toBeTruthy();
    expect(screen.getByLabelText(/^Design number 1, by Kavya R\./)).toBeTruthy();
  });

  it('a network failure goes quietly back, without an error', async () => {
    findWith(() => {
      throw new NetworkError('r', false);
    });
    await show(<StudioSearchScreen />);
    type('teak');
    await submit();
    expect(screen.queryByText("We couldn't search right now.")).toBeNull();
  });
});

describe('ST-03 facets (D-TC-69)', () => {
  beforeEach(stdRoutes);
  const FACETS = {
    groups: [
      {
        kind: 'material',
        options: [
          { slug: 'teak', label: 'Teak', basis: 'tagged' },
          { slug: 'brass', label: 'Brass', basis: 'mentioned' },
        ],
      },
      {
        kind: 'colour',
        options: [{ slug: 'beige', label: 'Beige', basis: 'measured' }],
      },
    ],
  };

  it('on 404 (switch off) there is no facet control', async () => {
    await show(<StudioSearchScreen />);
    expect(calls('/studio/facets')).toEqual(['/studio/facets']);
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
    expect(screen.queryByText('Material')).toBeNull();
  });

  it('shows the groups with where each option comes from, and applying searches with them', async () => {
    routes['GET /studio/facets'] = () => FACETS;
    findWith(() => designs([ideaItem(design(1))], { interpreted: [] }));
    await show(<StudioSearchScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    await flush();
    expect(screen.getByText('Material')).toBeTruthy();
    expect(screen.getByText('Colour')).toBeTruthy();
    expect(screen.getByText('Mentioned in the description')).toBeTruthy();
    expect(screen.getByText('Measured from the photo')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Teak' }));
    fireEvent.press(screen.getByRole('button', { name: 'Beige' }));
    fireEvent.press(screen.getByRole('button', { name: 'Show designs' }));
    await flush();
    expect(finds).toEqual([
      {
        chips: [
          { kind: 'material', slug: 'teak' },
          { kind: 'colour_family', slug: 'beige' },
        ],
        scope: 'designs',
        limit: 20,
      },
    ]);
    expect(sent('studio_facet_applied')).toEqual([{ kind: 'material' }, { kind: 'colour' }]);
  });

  it('a group the server omitted is not drawn', async () => {
    routes['GET /studio/facets'] = () => ({ groups: [FACETS.groups[1]] });
    await show(<StudioSearchScreen />);
    fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    await flush();
    expect(screen.getByText('Colour')).toBeTruthy();
    expect(screen.queryByText('Material')).toBeNull();
  });
});

describe('ST-03 events carry no text (D-TC-71)', () => {
  beforeEach(stdRoutes);

  it('every event parses against its schema and none carries the words', async () => {
    jest.useFakeTimers();
    firstSearch();
    routes['GET /studio/search/suggest'] = () => ({
      data: [{ kind: 'colour_family', slug: 'beige', label: 'Beige' }],
    });
    routes['GET /studio/search/related'] = () => ({ data: [JAPANDI] });
    await show(<StudioSearchScreen />);
    type('modern living room arch');
    await submit();
    type('arch bei');
    act(() => jest.advanceTimersByTime(250));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Beige, Colour' }));
    await flush();
    fireEvent.press(screen.getByRole('button', { name: 'Japandi' }));
    await flush();
    expect(mockTrack.mock.calls.length).toBeGreaterThan(3);
    for (const [name, props] of mockTrack.mock.calls) {
      expect(CLIENT_EVENT_PROPS[name as keyof typeof CLIENT_EVENT_PROPS].safeParse(props)).toEqual(
        expect.objectContaining({ success: true }),
      );
      expect(JSON.stringify(props)).not.toMatch(/modern|living|arch|bei|japandi/i);
    }
    // No route ever carries the text.
    expect(mockPush).not.toHaveBeenCalled();
    // Only suggest carries words in a link, and only the letters of the word being typed.
    expect(paths().filter((p) => p.includes('q='))).toEqual(['/studio/search/suggest?q=bei']);
    expect(paths().filter((p) => /arch|%20/.test(p.replace('/studio/search', '')))).toEqual([]);
  });
});

describe('ST-04 Category page (D-TC-68)', () => {
  const PAGE = {
    id: uuid(0xc01),
    slug: 'bedrooms',
    name: 'Bedrooms',
    descriptor: 'Calm rooms for rest, from compact to master suites.',
    rooms: ['bedroom', 'master_bedroom', 'kids_bedroom'],
  };

  it('is registered as ST-04 and resolves from its link', async () => {
    expect(ROUTE_SCREENS['studio/category/[slug]']).toBe('ST-04');
    mockParams = { slug: 'bedrooms' };
    routes['GET /studio/categories/bedrooms'] = () => PAGE;
    routes['GET /studio/feed'] = () => ({ data: [ideaItem(design(1))], next_cursor: null });
    await show(<StudioCategoryRoute />);
    expect(calls('/studio/categories/')).toEqual(['/studio/categories/bedrooms']);
    expect(screen.getByRole('header', { name: 'Bedrooms' })).toBeTruthy();
  });

  it('header, descriptor, room chips from its rooms and the scoped feed; the event names the id', async () => {
    routes['GET /studio/categories/bedrooms'] = () => PAGE;
    routes['GET /studio/feed'] = () => ({
      data: [ideaItem(design(1)), libItem(library(2))],
      next_cursor: null,
    });
    await show(<CategoryPage slug="bedrooms" />);
    expect(screen.getByRole('header', { name: 'Bedrooms' })).toBeTruthy();
    expect(screen.getByText(PAGE.descriptor)).toBeTruthy();
    expect(calls('/studio/feed?')).toEqual(['/studio/feed?limit=20&category=bedrooms']);
    expect(screen.getByLabelText('Designs for Bedrooms')).toBeTruthy();
    expect(sent('studio_category_opened')).toEqual([{ category_id: PAGE.id, from: 'link' }]);
    fireEvent.press(screen.getByRole('button', { name: "Kids' bedroom" }));
    await flush();
    expect(calls('/studio/feed?')[1]).toBe(
      '/studio/feed?limit=20&category=bedrooms&room=kids_bedroom',
    );
    fireEvent.press(screen.getByLabelText(/^Library design 2, from Tatva editorial/));
    expect(mockPush).toHaveBeenCalledWith(`/studio/library/${library(2).id}`);
  });

  it('shows a skeleton header while the category loads', async () => {
    routes['GET /studio/categories/bedrooms'] = () => new Promise(() => undefined);
    await show(<CategoryPage slug="bedrooms" />);
    expect(screen.getByTestId('category-header-skeleton')).toBeTruthy();
    expect(sent('studio_category_opened')).toEqual([]);
  });

  it('empty: says so by name with the room chips disabled', async () => {
    routes['GET /studio/categories/bedrooms'] = () => PAGE;
    routes['GET /studio/feed'] = () => ({ data: [], next_cursor: null });
    await show(<CategoryPage slug="bedrooms" />);
    expect(screen.getByText('No designs in Bedrooms yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bedroom' })).toBeDisabled();
  });

  it('an unknown category shows the unavailable state, back to the Studio', async () => {
    await show(<CategoryPage slug="gone-category" />);
    expect(screen.getByText('This category is not available.')).toBeTruthy();
    fireEvent.press(screen.getByText('Back to Design Studio'));
    expect(mockReplace).toHaveBeenCalledWith('/studio');
    expect(sent('studio_category_opened')).toEqual([]);
  });

  it('an error offers Try again', async () => {
    let fail = true;
    routes['GET /studio/categories/bedrooms'] = () => {
      if (fail) throw new ApiError('SERVICE_UNAVAILABLE', 503, 'r');
      return PAGE;
    };
    routes['GET /studio/feed'] = () => ({ data: [ideaItem(design(1))], next_cursor: null });
    await show(<CategoryPage slug="bedrooms" />);
    expect(screen.getByText('Could not load this category.')).toBeTruthy();
    fail = false;
    fireEvent.press(screen.getByText('Try again'));
    await flush();
    expect(screen.getByRole('header', { name: 'Bedrooms' })).toBeTruthy();
  });
});
