import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  CLIENT_EVENT_PROPS,
  type BoardCard,
  type Me,
  type StudioDesign,
  type StudioDesignDetail,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';
import { StudioDesignScreen } from '@/components/studio/StudioDesignScreen';
import { StudioEntry } from '@/components/studio/StudioEntry';
import { StudioFeed } from '@/components/studio/StudioFeed';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { resetDiscoveryCache } from './discovery';
import { resetStudioStatus, studioPath } from './studio';

/**
 * Design Studio Phase 1 (28-DESIGN-STUDIO doc 13): the Canvas entry, ST-01 feed (chips, filters,
 * pages, seed tag, open, save through C-04) and ST-02 detail (content, related, gone, retry). The
 * app is never run on the laptop; these run under jest only.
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
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: jest.fn(),
      navigate: jest.fn(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
  };
});

jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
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
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: jest.fn() },
}));

const { ApiError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };

type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
let flags = { canvas: true, boards: true };
let studioOn = true;
beforeEach(() => {
  mockRequest.mockReset();
  mockPush.mockReset();
  mockReplace.mockReset();
  mockTrack.mockReset();
  resetAppFlags();
  resetDiscoveryCache();
  resetStudioStatus();
  flags = { canvas: true, boards: true };
  studioOn = true;
  mockAuth.state = { kind: 'signed_in', me: ME };
  routes = {};
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags') return Promise.resolve(flags);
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
  act(() => netinfo().__emit({ isConnected: true, isInternetReachable: true }));
  await flush();
  return r;
}

// ---------------------------------------------------------------------------------------------

const T0 = '2026-10-31T06:00:00.000Z';
const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const design = (n: number, over: Partial<StudioDesign> = {}): StudioDesign => ({
  id: uuid(0x700 + n),
  title: `Design number ${n}`,
  summary: 'Lime plaster walls and a low teak console.',
  category: { slug: 'living-rooms', name: 'Living rooms' },
  is_seed: false,
  published_at: T0,
  idea: {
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
      alt: 'Living room by Kavya Rao',
    },
    room_type: 'living',
    styles: [{ slug: 'japandi', name: 'Japandi' }],
    caption: null,
    is_main: true,
    pair: null,
    published_at: T0,
    is_sample: false,
  },
  ...over,
});
const CATEGORIES = {
  data: [
    { slug: 'living-rooms', name: 'Living rooms', descriptor: null },
    { slug: 'pooja-corners', name: 'Pooja corners', descriptor: null },
  ],
};
const feedRoutes = (
  pages: Record<string, { data: StudioDesign[]; next_cursor: string | null }>,
) => {
  routes['GET /studio/categories'] = () => CATEGORIES;
  routes['GET /taxonomy/styles'] = () => ({ data: [] });
  // ST-01 reads the mixed feed from TC3.3 (D-TC-46): the same query on `/studio/feed`, each design
  // as an `idea_design` item.
  for (const [path, page] of Object.entries(pages)) {
    routes[`GET ${path.replace('/studio/designs?', '/studio/feed?')}`] = () => ({
      data: page.data.map((design) => ({ kind: 'idea_design' as const, design })),
      next_cursor: page.next_cursor,
    });
  }
};
const detailOf = (over: Partial<StudioDesignDetail> = {}): StudioDesignDetail => ({
  ...design(1),
  colours: [{ hex: '#c8b8a6', weight: 0.6, name: 'Warm beige' }],
  related: [design(2, { title: 'Compact living room' })],
  ...over,
});
const B1 = uuid(0xb01);
const board: BoardCard = {
  id: B1,
  name: 'Our living room',
  room_type: 'living',
  cover: null,
  cover_kind: 'empty',
  cover_swatches: [],
  thumbs: [],
  item_count: 3,
  tag: null,
  last_edited_at: T0,
};
/** The events the screens sent, parsed against the strict catalogue (no stray props). */
const sent = (name: keyof typeof CLIENT_EVENT_PROPS) =>
  mockTrack.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => CLIENT_EVENT_PROPS[name].parse(c[1]) as Record<string, unknown>);

describe('Canvas entry (DS-01)', () => {
  it('is drawn only while GET /studio/status answers on', async () => {
    studioOn = false;
    await show(<StudioEntry />);
    expect(screen.queryByTestId('studio-entry')).toBeNull();
  });

  it('opens the Studio and records studio_opened from the canvas', async () => {
    await show(<StudioEntry />);
    fireEvent.press(screen.getByLabelText('Open Design Studio'));
    expect(mockPush).toHaveBeenCalledWith('/studio');
    expect(sent('studio_opened')).toEqual([{ from: 'canvas' }]);
  });
});

describe('ST-01 Studio feed', () => {
  it('builds the query from slugs and enums only, never text', () => {
    expect(
      studioPath({ category: 'pooja-corners', rooms: ['living'], styles: ['japandi'] }, 'c.1'),
    ).toBe('/studio/designs?limit=20&category=pooja-corners&room=living&style=japandi&cursor=c.1');
  });

  it('shows the category chips with "All" selected, and each design by title and maker', async () => {
    feedRoutes({
      [studioPath()]: {
        data: [design(1), design(2, { is_seed: true, title: 'Sample balcony garden' })],
        next_cursor: null,
      },
    });
    await show(<StudioFeed />);
    expect(screen.getByRole('button', { name: 'All' }).props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByText('Pooja corners')).toBeTruthy();
    expect(screen.getByText('Design number 1')).toBeTruthy();
    // DS-07: the seed design carries the "Sample" tag.
    expect(screen.getByText('Sample balcony garden')).toBeTruthy();
    expect(screen.getAllByText('Sample')).toHaveLength(1);
  });

  it('a category chip restarts the feed for that category and records the filter as counts', async () => {
    feedRoutes({
      [studioPath()]: { data: [design(1)], next_cursor: null },
      [studioPath({ category: 'pooja-corners' })]: {
        data: [
          design(3, {
            title: 'Teak pooja niche',
            category: { slug: 'pooja-corners', name: 'Pooja corners' },
          }),
        ],
        next_cursor: null,
      },
    });
    await show(<StudioFeed />);
    fireEvent.press(screen.getByRole('button', { name: 'Pooja corners' }));
    await flush();
    expect(mockRequest.mock.calls.map((c) => c[0])).toContain(
      '/studio/feed?limit=20&category=pooja-corners',
    );
    expect(screen.getByText('Teak pooja niche')).toBeTruthy();
    expect(screen.queryByText('Design number 1')).toBeNull();
    expect(sent('studio_filter_applied')).toEqual([
      { category_set: true, room_count: 0, style_count: 0 },
    ]);
  });

  it('room filters from the sheet go in the query', async () => {
    feedRoutes({
      [studioPath()]: { data: [design(1)], next_cursor: null },
      [studioPath({ rooms: ['pooja'] })]: { data: [], next_cursor: null },
    });
    await show(<StudioFeed />);
    fireEvent.press(screen.getByTestId('studio-filters'));
    fireEvent.press(screen.getByRole('button', { name: 'Pooja room' }));
    fireEvent.press(screen.getByText('Show designs'));
    await flush();
    expect(mockRequest.mock.calls.map((c) => c[0])).toContain('/studio/feed?limit=20&room=pooja');
    expect(screen.getByLabelText('Filters (1)')).toBeTruthy();
  });

  it('opens a design on ST-02 and records studio_design_opened', async () => {
    feedRoutes({ [studioPath()]: { data: [design(1)], next_cursor: null } });
    await show(<StudioFeed />);
    fireEvent.press(screen.getByTestId('idea-photo'));
    expect(mockPush).toHaveBeenCalledWith(`/studio/${design(1).id}`);
    expect(sent('studio_design_opened')).toEqual([{ design_id: design(1).id, from: 'feed' }]);
  });

  it('saves the source photo to the suggested board through C-04 (DS-04)', async () => {
    feedRoutes({ [studioPath()]: { data: [design(1)], next_cursor: null } });
    routes['GET /boards'] = () => ({ data: [board], next_cursor: null });
    routes['GET /boards/saved-in'] = () => ({ board_ids: [] });
    routes['GET /boards/suggestion'] = () => ({ board_id: B1, reason: 'same_room' });
    let body: unknown = null;
    routes[`POST /boards/${B1}/items`] = (o) => {
      body = o?.body;
      return { item: null, suggested: true, already_present: false };
    };
    await show(<StudioFeed />);
    fireEvent.press(screen.getByLabelText('Save Design number 1 to a board'));
    await flush();
    expect(body).toEqual({ kind: 'idea', portfolio_image_id: design(1).idea.id });
  });

  it('shows no save control while boards are off', async () => {
    flags = { canvas: true, boards: false };
    feedRoutes({ [studioPath()]: { data: [design(1)], next_cursor: null } });
    await show(<StudioFeed />);
    expect(screen.queryByLabelText('Save Design number 1 to a board')).toBeNull();
    expect(screen.getByText('Design number 1')).toBeTruthy();
  });
});

describe('ST-02 Design detail', () => {
  const D = detailOf();

  it('shows the title, summary, meta line, maker and more in the category', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByRole('header', { name: 'Design number 1' })).toBeTruthy();
    expect(screen.getByText('Lime plaster walls and a low teak console.')).toBeTruthy();
    expect(screen.getByText('Living rooms · Living room · Japandi')).toBeTruthy();
    expect(screen.getByText('Kavya Rao')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'More in Living rooms' })).toBeTruthy();
    expect(screen.getByText('Compact living room')).toBeTruthy();
    // Not a seed: no sample note.
    expect(
      screen.queryByText("Sample design for staging, from Tatva's own photo library."),
    ).toBeNull();
  });

  it('says a seed design is a sample', async () => {
    const seed = detailOf({ is_seed: true, related: [] });
    routes[`GET /studio/designs/${seed.id}`] = () => seed;
    await show(<StudioDesignScreen id={seed.id} />);
    expect(screen.getByText('Sample')).toBeTruthy();
    expect(
      screen.getByText("Sample design for staging, from Tatva's own photo library."),
    ).toBeTruthy();
  });

  it('opens the project from "See the project"', async () => {
    routes[`GET /studio/designs/${D.id}`] = () => D;
    await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByText('See the project'));
    expect(mockPush).toHaveBeenCalledWith(`/professionals/kavya-rao/work/${D.idea.project_id}`);
  });

  it('reads "no longer available" for a 404, never why, and goes back to the Studio', async () => {
    routes[`GET /studio/designs/${D.id}`] = fail(new ApiError('STUDIO_DESIGN_NOT_FOUND', 404, 'r'));
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByText('This design is no longer available.')).toBeTruthy();
    expect(screen.queryByText('Kavya Rao')).toBeNull();
    fireEvent.press(screen.getByText('Back to Design Studio'));
    expect(mockReplace).toHaveBeenCalledWith('/studio');
  });

  it('offers "Try again" on a failed load, and it reloads', async () => {
    let n = 0;
    routes[`GET /studio/designs/${D.id}`] = () => {
      n += 1;
      if (n === 1) throw new ApiError('SERVICE_UNAVAILABLE', 503, 'r');
      return D;
    };
    await show(<StudioDesignScreen id={D.id} />);
    expect(screen.getByText('Could not load this design.')).toBeTruthy();
    fireEvent.press(screen.getByText('Try again'));
    await flush();
    expect(screen.getByRole('header', { name: 'Design number 1' })).toBeTruthy();
  });
});
