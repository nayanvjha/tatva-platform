import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  CLIENT_EVENT_PROPS,
  type CanvasFeedList,
  type Idea,
  type Me,
  type StudioDesign,
  type StudioDesignDetail,
  type StudioFeedList,
  type StudioFindDesigns,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { IdeasFeed } from '@/components/ideas/IdeasFeed';
import { EnquiryScreen } from '@/components/messaging/EnquiryScreen';
import { ToastProvider } from '@/components/Overlays';
import { StudioDesignScreen } from '@/components/studio/StudioDesignScreen';
import { StudioFeed } from '@/components/studio/StudioFeed';
import { StudioSearchScreen } from '@/components/studio/StudioSearchScreen';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { CANVAS_FIRST_PAGE_CACHE, canvasPath } from './canvas-feed';
import { resetDiscoveryCache } from './discovery';
import { writeCache } from './offline-cache';
import { ROUTE_SCREENS } from './screen-ids';
import { resetStudioStatus, STUDIO_FEED_FIRST_PAGE_CACHE, studioFeedPath } from './studio';

/**
 * Track C Part 2 in the app (TC2.5; D-TC-09, D-TC-15 to D-TC-19): the one Canvas feed with design
 * tiles and Studio chips, the offline first pages, ST-02's facts sheet and Message action, the
 * `studio_design` enquiry origin, and ST-03 Studio search. Jest only: the app is never run on the
 * laptop.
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
jest.mock('@/lib/analytics', () => ({
  track: (name: string, props: Record<string, unknown>, screenId?: string) =>
    mockTrack(name, props, screenId),
  useScreenViewed: () => undefined,
}));

const mockPush = jest.fn<void, unknown[]>();
const mockReplace = jest.fn<void, unknown[]>();
const mockBack = jest.fn<void, unknown[]>();
const mockSetParams = jest.fn<void, unknown[]>();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: (...a: unknown[]) => mockBack(...a),
      setParams: (...a: unknown[]) => mockSetParams(...a),
      navigate: jest.fn(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
  };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: {}, document: {} },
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
const mockStartGated = jest.fn<void, unknown[]>();
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: (...a: unknown[]) => mockStartGated(...a) },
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
let studioOn = true;
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockBack.mockReset();
  mockSetParams.mockReset();
  mockTrack.mockReset();
  mockStartGated.mockReset();
  mockFiles.clear();
  mockParams = {};
  resetAppFlags();
  resetDiscoveryCache();
  resetStudioStatus();
  studioOn = true;
  mockAuth.state = { kind: 'signed_in', me: ME };
  routes = {};
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve({ canvas: true, boards: false });
    if (path === '/studio/status') return Promise.resolve({ enabled: studioOn });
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

// ---------------------------------------------------------------------------------------------

const T0 = '2026-11-01T06:00:00.000Z';
const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const idea = (n: number, over: Partial<Idea> = {}): Idea => ({
  id: uuid(0x200 + n),
  project_id: uuid(0x300),
  project_title: 'Courtyard home',
  professional: PRO,
  image: {
    file_id: uuid(0xf00 + n),
    display: `https://img.test/${n}/display`,
    thumb: null,
    w400: `https://img.test/${n}/w400`,
    w800: `https://img.test/${n}/w800`,
    width: 800,
    height: 600,
    placeholder_hash: null,
    alt: 'Kitchen by Kavya Rao',
  },
  room_type: 'kitchen',
  styles: [],
  caption: null,
  is_main: n === 0,
  pair: null,
  published_at: T0,
  is_sample: false,
  ...over,
});
const design = (n: number, over: Partial<StudioDesign> = {}): StudioDesign => ({
  id: uuid(0x700 + n),
  title: `Design number ${n}`,
  summary: 'Lime plaster walls and a low teak console.',
  category: { slug: 'living-rooms', name: 'Living rooms' },
  is_seed: false,
  published_at: T0,
  idea: idea(n, { room_type: 'living' }),
  ...over,
});
const META = { thin_supply: false, styles_active: false, scope: null, widened: false };
const canvasPage = (
  data: CanvasFeedList['data'],
  next_cursor: string | null = null,
): CanvasFeedList => ({ data, next_cursor, meta: META });
const CATEGORIES = {
  data: [
    { slug: 'living-rooms', name: 'Living rooms', descriptor: null },
    { slug: 'pooja-corners', name: 'Pooja corners', descriptor: null },
  ],
};

// ---------------------------------------------------------------------------------------------

describe('C-01 one feed (TC2.5, D-TC-09)', () => {
  const MIXED = canvasPage(
    [
      { kind: 'idea', idea: idea(0) },
      { kind: 'design', design: design(1, { title: 'Olive modular kitchen' }) },
      { kind: 'design', design: design(2, { title: 'Sample pooja niche', is_seed: true }) },
    ],
    'c1',
  );
  beforeEach(() => {
    routes['GET /studio/categories'] = () => CATEGORIES;
  });

  it('builds the one-feed query from enums and slugs only', () => {
    expect(canvasPath({ rooms: ['kitchen'] }, 'pooja-corners', 'c.1')).toBe(
      '/canvas/feed?limit=20&room=kitchen&studio_category=pooja-corners&cursor=c.1',
    );
    expect(canvasPath()).toBe('/canvas/feed?limit=20');
  });

  it('with the Studio on, reads the one feed and draws ideas and designs in its order', async () => {
    routes['GET /canvas/feed'] = () => MIXED;
    await show(<IdeasFeed />);
    expect(paths()).toContain('/canvas/feed?limit=20');
    expect(paths().filter((p) => p.startsWith('/ideas?'))).toHaveLength(0);
    // The masonry places tiles by column, so the screen order is not the feed order; each tile
    // is there once, under its own spoken name.
    const labels = screen
      .getAllByLabelText(/, not saved$/)
      .map((n) => String(n.props.accessibilityLabel))
      .sort();
    expect(labels).toEqual([
      'Kitchen, by Kavya R., not saved',
      'Olive modular kitchen, by Kavya R., not saved',
      'Sample pooja niche, by Kavya R., sample, not saved',
    ]);
    expect(screen.getByLabelText('Ideas')).toBeTruthy();
  });

  it('a design tile opens ST-02 and an idea tile opens C-02', async () => {
    routes['GET /canvas/feed'] = () => MIXED;
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Olive modular kitchen, by Kavya R., not saved'));
    expect(mockPush).toHaveBeenLastCalledWith(`/studio/${design(1).id}`);
    expect(sent('studio_design_opened')).toEqual([{ design_id: design(1).id, from: 'canvas' }]);
    fireEvent.press(screen.getByLabelText('Kitchen, by Kavya R., not saved'));
    expect(mockPush).toHaveBeenLastCalledWith(`/ideas/${idea(0).id}`);
  });

  it('never shows a photo twice across pages', async () => {
    routes['GET /canvas/feed?limit=20&cursor=c1'] = () =>
      canvasPage([
        { kind: 'idea', idea: idea(1) },
        { kind: 'idea', idea: idea(3) },
      ]);
    routes['GET /canvas/feed'] = () => MIXED;
    await show(<IdeasFeed />);
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    await flush();
    expect(paths()).toContain('/canvas/feed?limit=20&cursor=c1');
    expect(screen.getAllByTestId('idea-photo')).toHaveLength(4);
  });

  it('the Studio chip group filters the feed and shows its selected state', async () => {
    routes['GET /canvas/feed?limit=20&studio_category=pooja-corners'] = () =>
      canvasPage([{ kind: 'design', design: design(5, { title: 'Carved pooja niche' }) }]);
    routes['GET /canvas/feed'] = () => MIXED;
    await show(<IdeasFeed />);
    expect(screen.getByLabelText('Studio categories')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Pooja corners' }));
    await flush();
    expect(paths()).toContain('/canvas/feed?limit=20&studio_category=pooja-corners');
    expect(
      screen.getByRole('button', { name: 'Pooja corners' }).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByLabelText('Carved pooja niche, by Kavya R., not saved')).toBeTruthy();
    expect(screen.queryByLabelText('Olive modular kitchen, by Kavya R., not saved')).toBeNull();
  });

  it('with the Studio off, reads GET /ideas exactly as before and draws no Studio chips', async () => {
    studioOn = false;
    routes['GET /ideas'] = () => ({ data: [idea(0)], next_cursor: null, meta: META });
    await show(<IdeasFeed />);
    expect(paths()).toContain('/ideas?limit=20');
    expect(paths().filter((p) => p.startsWith('/canvas/feed'))).toHaveLength(0);
    expect(screen.queryByLabelText('Studio categories')).toBeNull();
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
  });

  it('offline: the cached one-feed first page, with its designs and "Last updated"', async () => {
    writeCache(CANVAS_FIRST_PAGE_CACHE, MIXED, new Date());
    routes['GET /canvas/feed'] = fail(new NetworkError('r', false));
    await show(<IdeasFeed />);
    goOffline();
    await flush();
    expect(screen.getByLabelText('Olive modular kitchen, by Kavya R., not saved')).toBeTruthy();
    expect(screen.getByText(/^Last updated /)).toBeTruthy();
    expect(paths().filter((p) => p.includes('cursor='))).toHaveLength(0);
  });
});

describe('ST-01 additions (TC2.5, D-TC-17, D-TC-18)', () => {
  // ST-01 reads the mixed feed from TC3.3 (D-TC-46): each design as an `idea_design` item.
  const list = (data: StudioDesign[]): StudioFeedList => ({
    data: data.map((design) => ({ kind: 'idea_design' as const, design })),
    next_cursor: null,
  });
  beforeEach(() => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    routes['GET /taxonomy/styles'] = () => ({ data: [] });
  });

  it('caches the unfiltered first page and shows it offline with "Last updated"', async () => {
    routes[`GET ${studioFeedPath()}`] = () => list([design(1)]);
    const first = await show(<StudioFeed />);
    expect(screen.getByText('Design number 1')).toBeTruthy();
    first.unmount();
    routes[`GET ${studioFeedPath()}`] = fail(new NetworkError('r', false));
    await show(<StudioFeed />);
    expect(screen.getByText('Design number 1')).toBeTruthy();
    expect(screen.getByText(/^Last updated /)).toBeTruthy();
  });

  it('a seed design tile says ", sample" to screen readers', async () => {
    writeCache(STUDIO_FEED_FIRST_PAGE_CACHE, list([]), new Date());
    routes[`GET ${studioFeedPath()}`] = () =>
      list([design(2, { is_seed: true, title: 'Balcony' })]);
    await show(<StudioFeed />);
    expect(screen.getByLabelText('Balcony, by Kavya R., sample, not saved')).toBeTruthy();
  });

  it('the search row opens ST-03 without any text in the route', async () => {
    routes[`GET ${studioFeedPath()}`] = () => list([design(1)]);
    await show(<StudioFeed />);
    fireEvent.press(screen.getByLabelText('Search designs'));
    expect(mockPush).toHaveBeenCalledWith('/studio/search');
  });
});

describe('ST-02 facts and Message (TC2.5, D-TC-15, D-TC-16)', () => {
  const D: StudioDesignDetail = { ...design(1), colours: [], related: [] };
  const profile = (over: Record<string, unknown> = {}) => ({
    id: PRO.id,
    slug: PRO.slug,
    display_name: PRO.display_name,
    business_name: 'Kavya Rao Studio',
    headline: null,
    bio: null,
    primary_category: { id: uuid(0x500), slug: 'interior-designer', name: 'Interior designer' },
    categories: [{ id: uuid(0x500), slug: 'interior-designer', name: 'Interior designer' }],
    services: [],
    localities: [],
    years_experience: null,
    team_size: null,
    cover: null,
    verification: {
      verified_at: '2026-10-05T06:00:00.000Z',
      checked_doc_types: [],
      coa_checked_at: null,
      references_confirmed: 0,
      checks: [
        {
          kind: 'gov_photo_id',
          doc_type: null,
          count: null,
          checked_at: '2026-10-05T06:00:00.000Z',
        },
      ],
    },
    first_reply_median_s: null,
    projects: [],
    share_url: '/professionals/kavya-rao',
    viewer: null,
    is_sample: false,
    ...over,
  });
  beforeEach(() => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
  });

  it('the maker card shows the checks and month and opens the facts sheet', async () => {
    routes['GET /professionals/kavya-rao'] = () => profile();
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByText('Verified by Tatva: identity checked, Oct 2026')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Verified by Tatva. See what was checked'));
    await flush();
    expect(screen.getByText('What Tatva checked')).toBeTruthy();
    expect(sent('verification_facts_opened')).toEqual([{ professional_id: PRO.id }]);
  });

  it('"Message Kavya" opens M-03 for this design, by ids only', async () => {
    routes['GET /professionals/kavya-rao'] = () => profile();
    await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByText('Message Kavya'));
    expect(mockPush).toHaveBeenCalledWith(`/messages/new/kavya-rao?from=studio&design=${D.id}`);
  });

  it('a guest is sent to sign in first; the maker sees no Message action', async () => {
    mockAuth.state = { kind: 'signed_out' };
    routes['GET /professionals/kavya-rao'] = () => profile();
    const guest = await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByText('Message Kavya'));
    expect(mockStartGated).toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    guest.unmount();
    mockAuth.state = { kind: 'signed_in', me: ME };
    routes['GET /professionals/kavya-rao'] = () =>
      profile({
        viewer: {
          is_self: true,
          conversation_id: null,
          conversation_status: null,
          contact_disabled_reason: null,
          reenquiry_after: null,
        },
      });
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.queryByText('Message Kavya')).toBeNull();
  });

  it('M-03 from a design names the project and sends origin studio_design', async () => {
    routes['GET /professionals/kavya-rao'] = () => profile();
    routes[`GET /studio/designs/${D.id}`] = () => D;
    routes['GET /locations'] = () => ({ data: [] });
    routes['POST /conversations'] = () => {
      throw new ApiError('SERVICE_UNAVAILABLE', 503, 'r');
    };
    await show(<EnquiryScreen slug="kavya-rao" fromDesign={D.id} />);
    const field = screen.getByDisplayValue(/Courtyard home/);
    await act(async () => {
      fireEvent.changeText(
        screen.getByLabelText(/^Your message/),
        `${String(field.props.value)} Could you do our living room too?`,
      );
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send enquiry' }));
      await Promise.resolve();
    });
    await flush();
    const call = mockRequest.mock.calls.find(([p]) => p === '/conversations')!;
    expect((call[1]!.body as { origin?: string }).origin).toBe('studio_design');
    expect(paths().filter((p) => p.startsWith('/ideas'))).toHaveLength(0);
  });
});

describe('ST-03 Studio search (TC2.5, D-TC-19; on POST /studio/find since TC-4b)', () => {
  const result = (
    data: StudioDesign[],
    over: Partial<StudioFindDesigns['meta']> = {},
    next_cursor: string | null = null,
  ): StudioFindDesigns => ({
    scope: 'designs',
    data: data.map((d) => ({ kind: 'idea_design' as const, design: d })),
    next_cursor,
    meta: {
      interpreted: [],
      residual: 'teak',
      result_count: data.length,
      truncated: false,
      dropped_count: 0,
      ...over,
    },
  });
  let bodies: unknown[] = [];
  const answer = (r: StudioFindDesigns | Error) => {
    bodies = [];
    routes['POST /studio/find'] = (o) => {
      bodies.push(o?.body);
      if (r instanceof Error) throw r;
      return r;
    };
  };
  const type = (text: string) =>
    fireEvent.changeText(screen.getByLabelText('Search designs'), text);
  const submit = async () => {
    fireEvent(screen.getByLabelText('Search designs'), 'submitEditing');
    await flush();
  };

  it('is registered as ST-03', () => {
    expect(ROUTE_SCREENS['studio/search']).toBe('ST-03');
  });

  it('starts empty with a hint and the category suggestions', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    await show(<StudioSearchScreen />);
    expect(
      screen.getByText('Search curated designs by room, style, material or maker.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pooja corners' })).toBeTruthy();
  });

  it('while typing, refuses one character and a phone number before sending anything', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    answer(result([]));
    await show(<StudioSearchScreen />);
    type('a');
    await submit();
    expect(screen.getByText('Type at least 2 letters.')).toBeTruthy();
    type('call 9876543210');
    await submit();
    expect(screen.getByText("Search can't include phone numbers or long numbers.")).toBeTruthy();
    expect(bodies).toHaveLength(0);
  });

  it('results: the text only in the body, the count line, chips and design tiles', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    answer(
      result([design(1, { title: 'Teak pooja niche' })], {
        interpreted: [{ kind: 'room', slug: 'pooja', label: 'Pooja room', source: 'exact' }],
        residual: 'teak',
      }),
    );
    await show(<StudioSearchScreen />);
    type('pooja teak');
    await submit();
    expect(bodies).toEqual([{ q: 'pooja teak', scope: 'designs', limit: 20 }]);
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockSetParams).not.toHaveBeenCalled();
    expect(screen.getByText('1 design for pooja teak')).toBeTruthy();
    expect(screen.getByText('Pooja room')).toBeTruthy();
    expect(screen.getByLabelText('Designs for pooja teak')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Teak pooja niche, by Kavya R., not saved'));
    expect(mockPush).toHaveBeenCalledWith(`/studio/${design(1).id}`);
    expect(sent('studio_search_submitted')).toEqual([
      { chip_count: 1, text_length: 10, scope: 'designs' },
    ]);
    expect(sent('studio_design_opened')).toEqual([{ design_id: design(1).id, from: 'search' }]);
  });

  it('no results: says so with the words and offers Clear', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    answer(result([]));
    await show(<StudioSearchScreen />);
    type('marble swing');
    await submit();
    expect(screen.getByText('No designs match marble swing.')).toBeTruthy();
    fireEvent.press(screen.getByText('Clear'));
    await flush();
    expect(
      screen.getByText('Search curated designs by room, style, material or maker.'),
    ).toBeTruthy();
  });

  it('error: "Try again" sends the same search again', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    answer(new ApiError('SERVICE_UNAVAILABLE', 503, 'r'));
    await show(<StudioSearchScreen />);
    type('teak');
    await submit();
    expect(screen.getByText("We couldn't search right now.")).toBeTruthy();
    answer(result([design(1)]));
    fireEvent.press(screen.getByText('Try again'));
    await flush();
    expect(bodies).toEqual([{ q: 'teak', scope: 'designs', limit: 20 }]);
    expect(screen.getByText('1 design for teak')).toBeTruthy();
  });

  it('a category chip narrows the search in the body', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    answer(result([design(1)]));
    await show(<StudioSearchScreen />);
    type('teak');
    fireEvent.press(screen.getByRole('button', { name: 'Pooja corners' }));
    await flush();
    expect(bodies).toEqual([{ q: 'teak', category: 'pooja-corners', scope: 'designs', limit: 20 }]);
  });

  it('offline: the field is disabled with "Connect to search."', async () => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    await show(<StudioSearchScreen />);
    goOffline();
    await flush();
    expect(screen.getByLabelText('Search designs')).toBeDisabled();
    expect(screen.getByText('Connect to search.')).toBeTruthy();
  });
});
