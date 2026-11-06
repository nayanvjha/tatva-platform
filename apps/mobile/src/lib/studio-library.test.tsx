import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  CLIENT_EVENT_PROPS,
  type LibraryDesign,
  type LibraryDesignDetail,
  type Me,
  type StudioDesign,
  type StudioFeedItem,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { Image, Linking } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';
import { LibraryDesignScreen } from '@/components/studio/LibraryDesignScreen';
import { StudioFeed } from '@/components/studio/StudioFeed';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import { resetDiscoveryCache } from './discovery';
import { ROUTE_SCREENS } from './screen-ids';
import { resetStudioStatus, studioFeedPath } from './studio';

/**
 * The rights-first reader in the app (Track C Part 3, TC3.3; D-TC-46 to D-TC-49): ST-01 renders
 * idea and library designs from `GET /studio/feed` (kind tag, "{title}, from {source}", "Sample"
 * alone on a seed design, no bookmark on a library tile); ST-02 for a library design shows the kind
 * line, the source name and the licence's attribution footer verbatim, with no maker card and no
 * Save, shares the Tatva link only, and reads "no longer available" on a 404. Every image the
 * screens draw is a Tatva public address: no external URL is ever rendered. Jest only; the app is
 * never run on the laptop.
 */

// The public web origin is a build setting; the tests give it one so Share is drawn.
const mockShare = jest.fn<Promise<void>, [string, string]>(() => Promise.resolve());
jest.mock('@/lib/share', () => ({
  publicUrl: (path: string) => `https://tatva.example${path}`,
  shareLink: (title: string, url: string) => mockShare(title, url),
}));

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
/** The events the screens sent, parsed against the strict catalogue (no stray props). */
const sent = (name: keyof typeof CLIENT_EVENT_PROPS) =>
  mockTrack.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => CLIENT_EVENT_PROPS[name].parse(c[1]) as Record<string, unknown>);

const TATVA_IMAGES = 'https://api.tatva.test/api/v1/public/images/';
const library = (n: number, over: Partial<LibraryDesign> = {}): LibraryDesign => ({
  id: uuid(0x900 + n),
  title: `Library design ${n}`,
  summary: 'Brass bells against lime plaster.',
  category: { slug: 'pooja-corners', name: 'Pooja corners' },
  is_seed: false,
  published_at: T0,
  label: 'tatva_editorial',
  source_name: 'Tatva editorial',
  attribution: { text: 'Photo for Tatva by R. Iyer (studio commission)', url: null },
  room: 'pooja',
  image: {
    file_id: uuid(0xe00 + n),
    display: `${TATVA_IMAGES}${uuid(0xe00 + n)}/display/0a1b2c3d`,
    thumb: `${TATVA_IMAGES}${uuid(0xe00 + n)}/thumb/0a1b2c3d`,
    w400: `${TATVA_IMAGES}${uuid(0xe00 + n)}/w400/0a1b2c3d`,
    w800: `${TATVA_IMAGES}${uuid(0xe00 + n)}/w800/0a1b2c3d`,
    width: 1600,
    height: 1200,
    placeholder_hash: null,
    alt: `Library design ${n}, from Tatva editorial`,
  },
  ...over,
});
const tatvaDesign = (n: number, over: Partial<StudioDesign> = {}): StudioDesign => {
  const d = design(n, over);
  const file = d.idea.image.file_id;
  return {
    ...d,
    idea: {
      ...d.idea,
      image: {
        ...d.idea.image,
        display: `${TATVA_IMAGES}${file}/display/0a1b2c3d`,
        w400: `${TATVA_IMAGES}${file}/w400/0a1b2c3d`,
        w800: `${TATVA_IMAGES}${file}/w800/0a1b2c3d`,
      },
    },
  };
};
const ideaItem = (d: StudioDesign): StudioFeedItem => ({ kind: 'idea_design', design: d });
const libraryItemOf = (d: LibraryDesign): StudioFeedItem => ({ kind: 'library_design', design: d });

/** No image the screen draws may come from anywhere but Tatva's public image route (or a blur). */
function expectOnlyTatvaImages() {
  const uris = screen
    .UNSAFE_getAllByType(Image)
    .map((i) => (i.props.source as { uri?: string } | undefined)?.uri ?? '');
  expect(uris.length).toBeGreaterThan(0);
  for (const uri of uris)
    expect(uri.startsWith(TATVA_IMAGES) || uri.startsWith('data:')).toBe(true);
}

describe('ST-01 on GET /studio/feed (TC3.3, D-TC-46, D-TC-48)', () => {
  beforeEach(() => {
    routes['GET /studio/categories'] = () => CATEGORIES;
    routes['GET /taxonomy/styles'] = () => ({ data: [] });
  });

  it('renders both kinds: an idea tile by its maker, a library tile with its kind tag and source', async () => {
    routes[`GET ${studioFeedPath()}`] = () => ({
      data: [
        ideaItem(tatvaDesign(1)),
        libraryItemOf(library(1)),
        libraryItemOf(
          library(2, {
            label: 'licensed',
            source_name: 'Asha Creator Studio',
            title: 'A brass pooja shelf',
            attribution: { text: 'Photo by Asha', url: 'https://asha.example/credit' },
          }),
        ),
        libraryItemOf(
          library(3, {
            label: 'product_photo',
            source_name: 'Kitchen Works',
            title: 'A maker kitchen',
          }),
        ),
      ],
      next_cursor: null,
    });
    await show(<StudioFeed />);
    expect(mockRequest.mock.calls.map((c) => c[0])).toContain('/studio/feed?limit=20');
    expect(mockRequest.mock.calls.map((c) => c[0])).not.toContain('/studio/designs?limit=20');
    // The idea tile, as before.
    expect(screen.getByLabelText('Design number 1, by Kavya R., not saved')).toBeTruthy();
    // Library tiles: "{title}, from {source}", one kind tag each, the source under the title.
    expect(screen.getByLabelText('Library design 1, from Tatva editorial')).toBeTruthy();
    expect(screen.getByLabelText('A brass pooja shelf, from Asha Creator Studio')).toBeTruthy();
    expect(screen.getByLabelText('A maker kitchen, from Kitchen Works')).toBeTruthy();
    expect(screen.getAllByText('Tatva editorial')).toHaveLength(2); // the tag and the source line
    expect(screen.getByText('Licensed')).toBeTruthy();
    expect(screen.getByText('Product photo')).toBeTruthy();
    expect(screen.getByText('Asha Creator Studio')).toBeTruthy();
    // Only the idea tile has a bookmark (D-TC-49).
    expect(screen.getByLabelText('Save Design number 1 to a board')).toBeTruthy();
    expect(screen.queryByLabelText('Save Library design 1 to a board')).toBeNull();
    expect(screen.queryByLabelText('Save A brass pooja shelf to a board')).toBeNull();
    expectOnlyTatvaImages();
  });

  it('a seed library design shows only "Sample", never its kind tag', async () => {
    routes[`GET ${studioFeedPath()}`] = () => ({
      data: [libraryItemOf(library(4, { is_seed: true, title: 'Sample pooja corner' }))],
      next_cursor: null,
    });
    await show(<StudioFeed />);
    expect(screen.getByText('Sample')).toBeTruthy();
    expect(screen.getByLabelText('Sample pooja corner, from Tatva editorial, sample')).toBeTruthy();
    // "Tatva editorial" is the source line only, not a tag.
    expect(screen.getAllByText('Tatva editorial')).toHaveLength(1);
  });

  it('opens each kind on its own ST-02 route and records studio_design_opened', async () => {
    routes[`GET ${studioFeedPath()}`] = () => ({
      data: [ideaItem(tatvaDesign(1)), libraryItemOf(library(1))],
      next_cursor: null,
    });
    await show(<StudioFeed />);
    fireEvent.press(screen.getByLabelText('Library design 1, from Tatva editorial'));
    expect(mockPush).toHaveBeenLastCalledWith(`/studio/library/${library(1).id}`);
    fireEvent.press(screen.getByLabelText('Design number 1, by Kavya R., not saved'));
    expect(mockPush).toHaveBeenLastCalledWith(`/studio/${design(1).id}`);
    expect(sent('studio_design_opened')).toEqual([
      { design_id: library(1).id, from: 'feed' },
      { design_id: design(1).id, from: 'feed' },
    ]);
  });

  it('builds the feed query from slugs and enums only, as the old feed', () => {
    expect(studioFeedPath({ category: 'pooja-corners', rooms: ['pooja'] }, 'c.2')).toBe(
      '/studio/feed?limit=20&category=pooja-corners&room=pooja&cursor=c.2',
    );
  });
});

describe('ST-02 for a library design (TC3.3, D-TC-48, D-TC-49)', () => {
  const D: LibraryDesignDetail = {
    ...library(1, {
      label: 'licensed',
      source_name: 'Asha Creator Studio',
      attribution: {
        text: 'Photo by Asha Creator Studio, used under licence (CA-2026-07)',
        url: 'https://asha.example/credit',
      },
    }),
    colours: [{ hex: '#c8b8a6', weight: 0.6, name: 'Warm beige' }],
    related: [ideaItem(tatvaDesign(2, { title: 'Teak pooja niche' })), libraryItemOf(library(5))],
  };

  it('is ST-02 on its own route', () => {
    expect(ROUTE_SCREENS['studio/library/[id]']).toBe('ST-02');
    expect(ROUTE_SCREENS['studio/[id]']).toBe('ST-02');
  });

  it('shows the kind line, the source name and the attribution verbatim, with no maker card, and Save (TC-15)', async () => {
    routes[`GET /studio/library-designs/${D.id}`] = () => D;
    await show(<LibraryDesignScreen id={D.id} />);
    expect(mockRequest.mock.calls.map((c) => c[0])).toContain(`/studio/library-designs/${D.id}`);
    expect(screen.getByRole('header', { name: 'Library design 1' })).toBeTruthy();
    expect(screen.getByLabelText('Licensed, from Asha Creator Studio')).toBeTruthy();
    expect(screen.getByText('From Asha Creator Studio')).toBeTruthy();
    expect(
      screen.getByText('Photo by Asha Creator Studio, used under licence (CA-2026-07)'),
    ).toBeTruthy();
    expect(screen.getByText('Pooja corners · Pooja room')).toBeTruthy();
    // No maker card, no message, no project. TC-15 (D-EV-02) adds Save, closing D-TC-49.
    expect(screen.queryByText('Kavya Rao')).toBeNull();
    expect(screen.queryByText('See the project')).toBeNull();
    expect(screen.queryByText(/^Message /)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
    // More in the category, both kinds.
    expect(screen.getByRole('header', { name: 'More in Pooja corners' })).toBeTruthy();
    expect(screen.getByText('Teak pooja niche')).toBeTruthy();
    expect(screen.getByLabelText('Library design 5, from Tatva editorial')).toBeTruthy();
    expectOnlyTatvaImages();
  });

  it('opens the attribution link outside the app, only when the licence gives one', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    routes[`GET /studio/library-designs/${D.id}`] = () => D;
    const first = await show(<LibraryDesignScreen id={D.id} />);
    fireEvent.press(screen.getByRole('link', { name: 'Open the credit link' }));
    expect(open).toHaveBeenCalledWith('https://asha.example/credit');
    first.unmount();
    const plain = { ...D, attribution: { text: 'Photo for Tatva', url: null } };
    routes[`GET /studio/library-designs/${D.id}`] = () => plain;
    await show(<LibraryDesignScreen id={D.id} />);
    expect(screen.getByText('Photo for Tatva')).toBeTruthy();
    expect(screen.queryByText('Open the credit link')).toBeNull();
    open.mockRestore();
  });

  // TC-5b (D-TC-83) replaced TC3.3's web-only link, which opened nothing: Share now sends the app's
  // own link (the web address joins only while GET /community/status says web; see
  // studio-detail-tc5.test.tsx).
  it('shares the Tatva link, never the source', async () => {
    routes[`GET /studio/library-designs/${D.id}`] = () => D;
    await show(<LibraryDesignScreen id={D.id} />);
    fireEvent.press(screen.getByText('Share'));
    expect(mockShare).toHaveBeenCalledWith('Library design 1', `tatva://studio/library/${D.id}`);
    expect(JSON.stringify(mockShare.mock.calls)).not.toContain('asha.example');
  });

  it('a seed library design carries "Sample" and the sample note', async () => {
    const seed = { ...D, is_seed: true, related: [] };
    routes[`GET /studio/library-designs/${D.id}`] = () => seed;
    await show(<LibraryDesignScreen id={D.id} />);
    expect(screen.getByText('Sample')).toBeTruthy();
    expect(
      screen.getByText("Sample design for staging, from Tatva's own photo library."),
    ).toBeTruthy();
  });

  it('reads "no longer available" for a 404, never why, and goes back to the Studio', async () => {
    routes[`GET /studio/library-designs/${D.id}`] = fail(
      new ApiError('STUDIO_DESIGN_NOT_FOUND', 404, 'r'),
    );
    await show(<LibraryDesignScreen id={D.id} />);
    expect(screen.getByText('This design is no longer available.')).toBeTruthy();
    expect(screen.queryByText('Asha Creator Studio')).toBeNull();
    fireEvent.press(screen.getByText('Back to Design Studio'));
    expect(mockReplace).toHaveBeenCalledWith('/studio');
  });

  it('offers "Try again" on a failed load, and it reloads', async () => {
    let n = 0;
    routes[`GET /studio/library-designs/${D.id}`] = () => {
      n += 1;
      if (n === 1) throw new ApiError('SERVICE_UNAVAILABLE', 503, 'r');
      return D;
    };
    await show(<LibraryDesignScreen id={D.id} />);
    expect(screen.getByText('Could not load this design.')).toBeTruthy();
    fireEvent.press(screen.getByText('Try again'));
    await flush();
    expect(screen.getByRole('header', { name: 'Library design 1' })).toBeTruthy();
  });

  it('opens a related item on the route for its kind', async () => {
    routes[`GET /studio/library-designs/${D.id}`] = () => D;
    await show(<LibraryDesignScreen id={D.id} />);
    fireEvent.press(screen.getByLabelText('Library design 5, from Tatva editorial'));
    expect(mockPush).toHaveBeenLastCalledWith(`/studio/library/${library(5).id}`);
    expect(sent('studio_design_opened')).toEqual([{ design_id: library(5).id, from: 'related' }]);
  });
});
