import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type {
  BoardCard,
  BoardDetail,
  BoardItem,
  CanvasFeedList,
  Idea,
  IdeaDetail,
  LibraryDesign,
  LibraryDesignDetail,
  Me,
  StudioDesign,
  StudioDesignAttribution,
  StudioDesignDetail,
  StudioFeedItem,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { AccessibilityInfo, Animated, Image, Pressable, Text as RNText, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BoardDetailScreen } from '@/components/boards/BoardDetailScreen';
import { BoardEditor } from '@/components/boards/BoardEditor';
import { MyBoards } from '@/components/boards/MyBoards';
import { ShareBoardScreen } from '@/components/boards/ShareBoardScreen';
import { SharedBoardScreen } from '@/components/boards/SharedBoardScreen';
import { IdeaTile } from '@/components/canvas/IdeaTile';
import { pressedStyle } from '@/components/canvas/test-utils';
import { InterestsScreen } from '@/components/community/InterestsScreen';
import { TileMenu } from '@/components/community/TileMenu';
import { IdeaScreen } from '@/components/ideas/IdeaScreen';
import { IdeasFeed } from '@/components/ideas/IdeasFeed';
import { ToastProvider, useToast } from '@/components/Overlays';
import { CategoryPage } from '@/components/studio/CategoryPage';
import { KindTag } from '@/components/studio/KindTag';
import { LibraryDesignScreen } from '@/components/studio/LibraryDesignScreen';
import { StudioDesignScreen } from '@/components/studio/StudioDesignScreen';
import { StudioEntry } from '@/components/studio/StudioEntry';
import { StudioFeed } from '@/components/studio/StudioFeed';
import { StudioSearchScreen } from '@/components/studio/StudioSearchScreen';
import type * as ApiModule from '@/lib/api';
import { a11ySweep, type A11yIssue } from './a11y-sweep';
import { resetAppFlags } from './boards';
import { resetCommunityStatus } from './community';
import { resetDiscoveryCache } from './discovery';
import { resetInterests } from './member-controls';
import { resetRealProjects, resetStudioStatus } from './studio';

/**
 * The app accessibility sweep (Track C Part 14, TC14.5; D-TC-115). Renders the Track C screens with
 * the same mocks as their own screen tests, in the default, loading, empty, error and offline states,
 * and runs `a11ySweep` over each: every pressable has a role and a name, every target whose size is
 * known is 44 pt or more with its hit slop, tile captions keep to two lines and no fixed-height box
 * holds text. Animated parts take the reduced-motion path when the phone asks for it, and tags carry
 * words, never colour alone. Jest only: the app is never run on the laptop; VoiceOver, TalkBack and
 * the largest text size are the founder's walk (WALK-TC14).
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
jest.mock('@/lib/analytics', () => ({
  track: jest.fn(),
  useScreenViewed: () => undefined,
}));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: jest.fn(),
      replace: jest.fn(),
      back: jest.fn(),
      setParams: jest.fn(),
      navigate: jest.fn(),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => ({}),
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
    useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
    Stack: { Screen: () => null },
  };
});
jest.mock('expo-file-system', () => ({
  Paths: { cache: {}, document: {} },
  File: class {
    exists = false;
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

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const ME = {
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
} as Me;
const mockAuth = {
  state: { kind: 'signed_in', me: ME } as object,
  setMe: jest.fn(),
  forget: jest.fn(),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: jest.fn() },
}));

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const netinfo = () => require('@react-native-community/netinfo') as { __emit: (s: object) => void };

// ---- fixtures -----------------------------------------------------------------------------------

const T0 = '2026-11-01T06:00:00.000Z';
const IMAGES = 'https://api.tatva.test/api/v1/public/images/';
const PRO = {
  id: uuid(0x400),
  slug: 'kavya-rao',
  display_name: 'Kavya Rao',
  verified: true as const,
};
const tileImage = (n: number) => ({
  file_id: uuid(0xf00 + n),
  display: `${IMAGES}${n}/display/1`,
  thumb: null,
  w400: `${IMAGES}${n}/w400/1`,
  w800: `${IMAGES}${n}/w800/1`,
  width: 800,
  height: 600,
  placeholder_hash: null,
  alt: 'A living room in lime plaster',
});
const idea = (n: number, over: Partial<Idea> = {}): Idea => ({
  id: uuid(0x200 + n),
  project_id: uuid(0x300),
  project_title: 'Courtyard home',
  professional: PRO,
  image: tileImage(n),
  room_type: 'living',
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
  idea: idea(n),
  ...over,
});
const library = (n: number, over: Partial<LibraryDesign> = {}): LibraryDesign => ({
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
  image: tileImage(0x50 + n),
  ...over,
});
const META = { thin_supply: false, styles_active: false, scope: null, widened: false };
const CANVAS: CanvasFeedList = {
  data: [
    { kind: 'idea', idea: idea(0) },
    { kind: 'design', design: design(1, { title: 'Olive modular kitchen' }) },
    { kind: 'design', design: design(2, { title: 'Sample pooja niche', is_seed: true }) },
  ],
  next_cursor: null,
  meta: META,
};
const STUDIO_FEED = {
  data: [
    { kind: 'idea_design', design: design(1) },
    { kind: 'library_design', design: library(2) },
    {
      kind: 'library_design',
      design: library(3, { label: 'licensed', source_name: 'Studio Nila' }),
    },
    {
      kind: 'library_design',
      design: library(4, { label: 'product_photo', source_name: 'Kitchen Works' }),
    },
    { kind: 'idea_design', design: design(5, { is_seed: true, title: 'Sample balcony' }) },
  ] as StudioFeedItem[],
  next_cursor: null,
};
const CATEGORIES = {
  data: [
    { slug: 'living-rooms', name: 'Living rooms', descriptor: null },
    { slug: 'pooja-corners', name: 'Pooja corners', descriptor: null },
  ],
};
const D: StudioDesignDetail = { ...design(1), colours: [], related: [design(3)] };
const attribution = (over: Partial<StudioDesignAttribution> = {}): StudioDesignAttribution => ({
  design_id: D.id,
  content_kind: 'completed_project',
  tag: null,
  credit: { kind: 'professional', role: 'photo', name: 'Kavya Rao', slug: 'kavya-rao' },
  rights_line: null,
  badges: { reviewed: false, site_verified_sizes: false },
  ...over,
});
const L: LibraryDesignDetail = {
  ...library(1, { label: 'licensed', source_name: 'Studio Nila' }),
  colours: [],
  related: [{ kind: 'idea_design', design: design(4) }],
};
const IDEA: IdeaDetail = {
  ...idea(1),
  styles: [{ slug: 'japandi', name: 'Japandi' }],
  colours: [{ hex: '#c8b8a6', weight: 1, name: 'Warm beige' }],
  position: { index: 1, count: 3 },
  category: { id: uuid(0x500), slug: 'interior-designer', name: 'Interior designer' },
  locality: { id: uuid(0x600), slug: 'sector-56', name: 'Sector 56' },
};
const CATEGORY_PAGE = {
  id: uuid(0xc01),
  slug: 'bedrooms',
  name: 'Bedrooms',
  descriptor: 'Calm rooms for rest, from compact to master suites.',
  rooms: ['bedroom', 'master_bedroom', 'kids_bedroom'],
};
const INTERESTS = {
  room_types: ['kitchen'],
  style_ids: [],
  material_ids: [],
  colour_family_ids: [],
  limits: { rooms: 3, styles: 3, materials: 2, colour_families: 5 },
  options: {
    materials: [{ id: uuid(0x701), slug: 'teak', name: 'Teak' }],
    colour_families: [{ id: uuid(0x710), slug: 'beige', name: 'Beige' }],
  },
};
const STYLES = {
  data: [{ id: uuid(0x900), slug: 'japandi', name: 'Japandi', descriptor: null, sort_order: 1 }],
};
const B1 = uuid(0xb1);
const CONV = uuid(0xc1);
const card = (over: Partial<BoardCard> = {}): BoardCard => ({
  id: B1,
  name: 'Living room, Sector 56',
  room_type: 'living',
  cover: null,
  cover_kind: 'empty',
  cover_swatches: [],
  thumbs: [],
  item_count: 0,
  tag: null,
  last_edited_at: T0,
  ...over,
});
const snapshot = {
  title: 'Warm living',
  professional_name: 'Ananya Sethi',
  placeholder_hash: null,
  w: 800,
  h: 600,
};
const boardImage = (n: number) => ({
  file_id: uuid(0xf00 + n),
  url: `https://img.test/${n}.jpg`,
  width: 800,
  height: 600,
  alt: `Living room ${n}`,
});
const ideaItem = (n: number, over: Partial<BoardItem> = {}): BoardItem => ({
  id: uuid(0x100 + n),
  board_id: B1,
  kind: 'idea',
  state: 'ok',
  sort_order: n,
  is_sample: false,
  idea: {
    portfolio_image_id: uuid(0x200 + n),
    project_id: uuid(0x300),
    professional: { id: uuid(0x400), slug: 'ananya-sethi', display_name: 'Ananya Sethi' },
    image: boardImage(n),
  },
  note_text: null,
  swatch: null,
  snapshot,
  created_at: T0,
  ...over,
});
const BOARD: BoardDetail = {
  ...card({ item_count: 4, cover: boardImage(0), cover_kind: 'first_image' }),
  items: [
    ideaItem(0),
    ideaItem(1),
    { ...ideaItem(2), kind: 'note', idea: null, note_text: 'Keep the window seat' },
    { ...ideaItem(3), state: 'unavailable', idea: null },
  ],
  palette: [{ hex: '#c8b8a6', name: 'Warm beige' }],
  shares: { conversation_count: 1, link_active: false },
};
const LIMITS = {
  boards: { used: 1, limit: 50 },
  items_per_board: 300,
  notes_per_board: 100,
  note_length: 500,
};

// ---- the harness --------------------------------------------------------------------------------

type Handler = (opts?: RequestOpts) => unknown;
let routes: Record<string, Handler> = {};
beforeEach(() => {
  mockRequest.mockReset();
  resetAppFlags();
  resetDiscoveryCache();
  resetStudioStatus();
  resetCommunityStatus();
  resetInterests();
  resetRealProjects();
  routes = {};
  mockRequest.mockImplementation((path, opts) => {
    const key = `${opts?.method ?? 'GET'} ${path}`;
    if (path === '/app/flags')
      return Promise.resolve({ canvas: true, boards: true, canvas_prefs: false });
    if (path === '/studio/status') return Promise.resolve({ enabled: true });
    if (path === '/community/status')
      return Promise.resolve({ enabled: true, foryou: false, web: false });
    const hit = Object.keys(routes)
      .sort((a, b) => b.length - a.length)
      .find((k) => key === k || key.startsWith(`${k}?`) || key.startsWith(`${k}&`));
    if (!hit) return Promise.reject(new ApiError('NOT_FOUND', 404, 'r'));
    try {
      return Promise.resolve(routes[hit]!(opts));
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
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
async function show(ui: ReactModule.ReactElement, online = true) {
  const r = render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );
  act(() => netinfo().__emit({ isConnected: online, isInternetReachable: online }));
  await flush();
  return r;
}

type State = 'default' | 'loading' | 'empty' | 'error' | 'offline';
interface Spec {
  name: string;
  ui: () => ReactModule.ReactElement;
  /** The routes of the default state. */
  routes: Record<string, Handler>;
  /** Text the default state must show, so the sweep never passes over an empty screen. */
  sees: RegExp;
  /** The route whose answer makes the loading, error and offline states. */
  main: string;
  /** Overrides for the empty state; the screen has no empty state when absent. */
  empty?: Record<string, Handler>;
}

const never: Handler = () => new Promise(() => undefined);
const fails =
  (err: unknown): Handler =>
  () => {
    throw err;
  };

async function sweepState(spec: Spec, state: State): Promise<string[]> {
  routes = { ...spec.routes };
  if (state === 'loading') routes[spec.main] = never;
  if (state === 'error') routes[spec.main] = fails(new ApiError('SERVICE_UNAVAILABLE', 503, 'r'));
  if (state === 'offline') routes[spec.main] = fails(new NetworkError('r', false));
  if (state === 'empty') Object.assign(routes, spec.empty);
  const r = await show(spec.ui(), state !== 'offline');
  if (state === 'default') {
    const seen = [...screen.queryAllByText(spec.sees), ...screen.queryAllByLabelText(spec.sees)];
    expect({ screen: spec.name, sees: seen.length > 0 }).toEqual({ screen: spec.name, sees: true });
  }
  const issues = a11ySweep(screen.root);
  r.unmount();
  return issues.map(
    (i: A11yIssue) =>
      `${spec.name} [${state}] ${i.rule}: ${i.where}${i.detail ? ` (${i.detail})` : ''}`,
  );
}

const SCREENS: Spec[] = [
  {
    name: 'C-01 one feed',
    sees: /Olive modular kitchen/,
    ui: () => <IdeasFeed />,
    routes: { 'GET /canvas/feed': () => CANVAS, 'GET /studio/categories': () => CATEGORIES },
    main: 'GET /canvas/feed',
    empty: { 'GET /canvas/feed': () => ({ data: [], next_cursor: null, meta: META }) },
  },
  {
    name: 'C-02 idea',
    sees: /Kavya Rao/,
    ui: () => <IdeaScreen id={IDEA.id} depth={0} />,
    routes: {
      [`GET /ideas/${IDEA.id}`]: () => IDEA,
      [`GET /ideas/${IDEA.id}/related`]: () => ({ data: [idea(5), idea(6)] }),
    },
    main: `GET /ideas/${IDEA.id}`,
  },
  {
    name: 'ST-01 Studio feed',
    sees: /Library design 2/,
    ui: () => <StudioFeed />,
    routes: {
      'GET /studio/feed': () => STUDIO_FEED,
      'GET /studio/categories': () => CATEGORIES,
      'GET /taxonomy/styles': () => ({ data: [] }),
    },
    main: 'GET /studio/feed',
    empty: { 'GET /studio/feed': () => ({ data: [], next_cursor: null }) },
  },
  {
    name: 'ST-02 idea design',
    sees: /Design number 1/,
    ui: () => <StudioDesignScreen id={D.id} />,
    routes: {
      [`GET /studio/designs/${D.id}`]: () => D,
      [`GET /studio/designs/${D.id}/attribution`]: () => attribution(),
      [`GET /studio/designs/${D.id}/community`]: () => ({
        likes_count: 0,
        liked: false,
        comments_count: 0,
        saved: false,
      }),
      [`GET /studio/designs/${D.id}/same-maker`]: () => ({ data: [design(6)] }),
    },
    main: `GET /studio/designs/${D.id}`,
  },
  {
    name: 'ST-02 library design',
    sees: /Library design 1/,
    ui: () => <LibraryDesignScreen id={L.id} />,
    routes: {
      [`GET /studio/library-designs/${L.id}`]: () => L,
      [`GET /studio/designs/${L.id}/attribution`]: () =>
        attribution({
          design_id: L.id,
          content_kind: 'editorial',
          tag: 'licensed',
          credit: {
            kind: 'source',
            source_name: 'Studio Nila',
            text: 'Photo by Studio Nila',
            url: null,
          },
        }),
    },
    main: `GET /studio/library-designs/${L.id}`,
  },
  {
    name: 'ST-03 search',
    sees: /Living rooms/,
    ui: () => <StudioSearchScreen />,
    routes: {
      'GET /studio/categories': () => CATEGORIES,
      'GET /studio/search/popular': () => ({ data: [] }),
    },
    main: 'GET /studio/categories',
  },
  {
    name: 'ST-04 category',
    sees: /Bedrooms/,
    ui: () => <CategoryPage slug="bedrooms" />,
    routes: {
      'GET /studio/categories/bedrooms': () => CATEGORY_PAGE,
      'GET /studio/feed': () => STUDIO_FEED,
    },
    main: 'GET /studio/categories/bedrooms',
    empty: { 'GET /studio/feed': () => ({ data: [], next_cursor: null }) },
  },
  {
    name: 'ST-05 interests',
    sees: /Teak/,
    ui: () => <InterestsScreen />,
    routes: { 'GET /me/interests': () => INTERESTS, 'GET /taxonomy/styles': () => STYLES },
    main: 'GET /me/interests',
  },
  {
    name: 'B-01 my boards',
    sees: /Kitchen/,
    ui: () => <MyBoards />,
    routes: {
      'GET /boards': () => ({
        data: [card({ item_count: 2 }), card({ id: uuid(0xb2), name: 'Kitchen' })],
        next_cursor: null,
      }),
      'GET /boards/limits': () => LIMITS,
    },
    main: 'GET /boards',
    empty: { 'GET /boards': () => ({ data: [], next_cursor: null }) },
  },
  {
    name: 'B-02 board',
    sees: /Keep the window seat/,
    ui: () => <BoardDetailScreen id={B1} />,
    routes: {
      [`GET /boards/${B1}`]: () => BOARD,
      'GET /boards/limits': () => LIMITS,
      [`GET /boards/${B1}/details`]: () => ({ description: 'For the Sector 56 flat.' }),
    },
    main: `GET /boards/${B1}`,
    empty: { [`GET /boards/${B1}`]: () => ({ ...BOARD, item_count: 0, items: [], palette: [] }) },
  },
  {
    name: 'B-03 board editor',
    sees: /Living room, Sector 56/,
    ui: () => <BoardEditor boardId={B1} />,
    routes: { [`GET /boards/${B1}`]: () => BOARD, 'GET /boards/limits': () => LIMITS },
    main: `GET /boards/${B1}`,
  },
  {
    name: 'B-05 share',
    sees: /Living room, Sector 56|conversation/i,
    ui: () => <ShareBoardScreen id={B1} />,
    routes: {
      [`GET /boards/${B1}`]: () => BOARD,
      [`GET /boards/${B1}/shares`]: () => ({ data: [] }),
      'GET /conversations': () => ({ data: [], next_cursor: null }),
    },
    main: `GET /boards/${B1}`,
  },
  {
    name: 'B-06 shared board',
    sees: /Living room, Sector 56/,
    ui: () => <SharedBoardScreen boardId={B1} conversationId={CONV} />,
    routes: {
      [`GET /shared-boards/by-conversation/${CONV}/${B1}`]: () => ({
        ...BOARD,
        owner: { name: 'Priya M.' },
      }),
    },
    main: `GET /shared-boards/by-conversation/${CONV}/${B1}`,
  },
];

describe('the a11y sweep over the Track C screens (D-TC-115)', () => {
  it.each(SCREENS.map((s) => [s.name, s] as const))('%s in every state', async (_name, spec) => {
    const found: string[] = [];
    for (const state of ['default', 'loading', 'empty', 'error', 'offline'] as State[]) {
      if (state === 'empty' && !spec.empty) continue;
      found.push(...(await sweepState(spec, state)));
    }
    expect(found).toEqual([]);
  });
});

describe('the sweep itself (D-TC-115)', () => {
  it('reports a pressable with no role or name, a small target, a long caption and a fixed box', async () => {
    const r = await show(
      <View>
        <Pressable onPress={() => undefined} style={{ width: 30, height: 30 }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Tile" onPress={() => undefined}>
          <Image source={{ uri: 'https://img.test/1.jpg' }} style={{ width: 100, height: 100 }} />
          <RNText>A caption that may run on</RNText>
        </Pressable>
        <View style={{ height: 40 }}>
          <RNText>Grows at large text</RNText>
        </View>
      </View>,
    );
    expect(a11ySweep(screen.root).map((i) => i.rule)).toEqual([
      'role',
      'name',
      'target',
      'target',
      'caption',
      'fixed-height',
    ]);
    r.unmount();
  });
});

describe('the tile menu and the "Hidden. Undo" toast (D-TC-93)', () => {
  it('pass the sweep: "Not for me" and Undo are named buttons of full size', async () => {
    function Hidden() {
      const toast = useToast();
      return (
        <TileMenu
          visible
          onClose={() => undefined}
          onNotForMe={() => toast('Hidden.', { label: 'Undo', onPress: () => undefined })}
        />
      );
    }
    await show(<Hidden />);
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.press(screen.getByRole('button', { name: 'Not for me' }));
    await flush();
    expect(screen.getByText('Hidden.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(a11ySweep(screen.root)).toEqual([]);
  });
});

const ST02_IDEA_ROUTES: Record<string, Handler> = {
  [`GET /studio/designs/${D.id}`]: () => D,
  [`GET /studio/designs/${D.id}/attribution`]: () => attribution(),
  [`GET /studio/designs/${D.id}/community`]: () => ({
    likes_count: 0,
    liked: false,
    comments_count: 0,
    saved: false,
  }),
  [`GET /studio/designs/${D.id}/same-maker`]: () => ({ data: [] }),
};
const ST02_LIBRARY_ROUTES: Record<string, Handler> = {
  [`GET /studio/library-designs/${L.id}`]: () => L,
  [`GET /studio/designs/${L.id}/attribution`]: () =>
    attribution({ design_id: L.id, content_kind: 'editorial', tag: 'licensed' }),
};

describe('TC-15 Report and Block on ST-02 (D-EV-01)', () => {
  it('an idea design offers Report this design and Block or report, both pass the sweep', async () => {
    routes = { ...ST02_IDEA_ROUTES };
    let sent: unknown = null;
    routes['POST /reports'] = (opts) => {
      sent = opts?.body;
      return { report_id: uuid(0xabc), status: 'open' };
    };
    await show(<StudioDesignScreen id={D.id} />);
    fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await flush();
    expect(screen.getByText('Report this design')).toBeTruthy();
    expect(screen.getByText('Block or report Kavya')).toBeTruthy();
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.press(screen.getByText('Report this design'));
    await flush();
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.press(screen.getByText('Spam'));
    fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    expect(sent).toMatchObject({
      target_type: 'portfolio_image',
      target_id: D.idea.id,
      reason: 'spam',
      source_screen_id: 'ST-02',
    });
    expect(screen.getByText('Thanks. Our team will review this design.')).toBeTruthy();
  });

  it('a library design offers Report only, with no person line, and sends library_design', async () => {
    routes = { ...ST02_LIBRARY_ROUTES };
    let sent: unknown = null;
    routes['POST /reports'] = (opts) => {
      sent = opts?.body;
      return { report_id: uuid(0xabd), status: 'open' };
    };
    await show(<LibraryDesignScreen id={L.id} />);
    fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    await flush();
    expect(screen.queryByText(/Block or report/)).toBeNull();
    fireEvent.press(screen.getByText('Report this design'));
    await flush();
    expect(screen.queryByText("The person won't know who reported them.")).toBeNull();
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.press(screen.getByText('Copyright'));
    fireEvent.press(screen.getByRole('button', { name: 'Send report' }));
    await flush();
    expect(sent).toMatchObject({ target_type: 'library_design', target_id: L.id });
  });

  it('a guest is sent to sign in and comes back to the design', async () => {
    const before = mockAuth.state;
    mockAuth.state = { kind: 'guest' };
    try {
      routes = { ...ST02_LIBRARY_ROUTES };
      await show(<LibraryDesignScreen id={L.id} />);
      fireEvent.press(screen.getByRole('button', { name: 'More options' }));
      await flush();
      fireEvent.press(screen.getByText('Report this design'));
      await flush();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { signInFlow } = require('@/lib/sign-in-flow') as {
        signInFlow: { startGated: jest.Mock };
      };
      expect(signInFlow.startGated).toHaveBeenCalledWith(
        'Sign in to report this',
        `/studio/library/${L.id}`,
      );
    } finally {
      mockAuth.state = before;
    }
  });
});

describe('TC-15 library designs on boards and item notes (D-EV-02, D-EV-04)', () => {
  const LIB_ITEM = {
    id: uuid(0x1a1),
    board_id: B1,
    kind: 'library_design' as const,
    state: 'ok' as const,
    sort_order: 1,
    design: library(7, { title: 'Brass bell shelf' }),
    snapshot: { ...snapshot, title: 'Brass bell shelf' },
    created_at: T0,
  };
  const EXTRAS = {
    board_id: B1,
    library_items: [LIB_ITEM],
    notes: [{ item_id: uuid(0x100), note: 'For the window wall' }],
  };

  it('ST-02 library Save sends the design to a board through C-04', async () => {
    routes = { ...ST02_LIBRARY_ROUTES };
    let body: unknown = null;
    routes['GET /boards'] = () => ({ data: [card({ item_count: 2 })], next_cursor: null });
    routes['GET /boards/limits'] = () => LIMITS;
    routes['GET /boards/suggestion'] = () => ({ board_id: B1, reason: 'last_used' });
    routes[`GET /boards/saved-in?library_design_id=${L.id}`] = () => ({ board_ids: [] });
    routes[`POST /boards/${B1}/items`] = (opts) => {
      body = opts?.body;
      return {
        item: { ...ideaItem(9), kind: 'library_design', idea: null },
        suggested: true,
        already_present: false,
      };
    };
    await show(<LibraryDesignScreen id={L.id} />);
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await flush();
    expect(body).toEqual({ kind: 'library_design', design_id: L.id });
    expect(a11ySweep(screen.root)).toEqual([]);
  });

  it('B-02 draws the library design and the note, and edits a note with the screen message', async () => {
    routes = {
      [`GET /boards/${B1}`]: () => BOARD,
      'GET /boards/limits': () => LIMITS,
      [`GET /boards/${B1}/extras`]: () => EXTRAS,
    };
    let patched: unknown = null;
    routes[`PATCH /boards/${B1}/items/${uuid(0x100)}`] = (opts) => {
      patched = opts?.body;
      throw new ApiError('BLOCKED_TEXT', 422, 'r');
    };
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('Brass bell shelf')).toBeTruthy();
    expect(screen.getByLabelText('Your note: For the window wall')).toBeTruthy();
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.press(screen.getAllByRole('button', { name: 'Item actions, Warm living' })[0]!);
    await flush();
    fireEvent.press(screen.getByText('Edit note'));
    await flush();
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.changeText(screen.getByDisplayValue('For the window wall'), 'Call 98765 43210');
    fireEvent.press(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
    await flush();
    expect(patched).toEqual({ item_note: 'Call 98765 43210' });
    expect(
      screen.getByText('Remove phone numbers and links. Share contact details in Messages.'),
    ).toBeTruthy();
  });
});

describe('TC-15 "Real projects only" on ST-01 (D-EV-03)', () => {
  const feedRoutes = (): Record<string, Handler> => ({
    'GET /studio/feed': () => STUDIO_FEED,
    'GET /studio/categories': () => CATEGORIES,
    'GET /taxonomy/styles': () => ({ data: [] }),
  });

  it('a member reads the remembered choice, toggles it with PUT, and the feed asks for it', async () => {
    routes = { ...feedRoutes() };
    routes['GET /studio/preferences'] = () => ({ real_projects_only: false });
    let put: unknown = null;
    routes['PUT /studio/preferences'] = (opts) => {
      put = opts?.body;
      return { real_projects_only: true };
    };
    await show(<StudioFeed />);
    const toggle = screen.getByRole('switch', { name: 'Real projects only' });
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
    expect(a11ySweep(screen.root)).toEqual([]);
    fireEvent.press(toggle);
    await flush();
    expect(put).toEqual({ real_projects_only: true });
    const paths = mockRequest.mock.calls.map((c) => c[0]);
    expect(
      paths.some((p) => p.startsWith('/studio/feed?') && p.includes('real_projects_only=true')),
    ).toBe(true);
    expect(
      screen.getByRole('switch', { name: 'Real projects only' }).props.accessibilityState,
    ).toMatchObject({
      checked: true,
    });
  });

  it('a guest keeps it in memory, sent with each request, never stored', async () => {
    const before = mockAuth.state;
    mockAuth.state = { kind: 'guest' };
    try {
      routes = { ...feedRoutes() };
      await show(<StudioFeed />);
      fireEvent.press(screen.getByRole('switch', { name: 'Real projects only' }));
      await flush();
      const calls = mockRequest.mock.calls.map((c) => `${c[1]?.method ?? 'GET'} ${c[0]}`);
      expect(calls.some((c) => c.includes('/studio/preferences'))).toBe(false);
      expect(
        calls.some(
          (c) => c.startsWith('GET /studio/feed?') && c.includes('real_projects_only=true'),
        ),
      ).toBe(true);
    } finally {
      mockAuth.state = before;
    }
  });
});

describe('TC-15 board names are screened (D-EV-05)', () => {
  it('B-03 says what to fix when the server refuses the name', async () => {
    routes = {
      'GET /boards/limits': () => LIMITS,
      'GET /boards': () => ({ data: [], next_cursor: null }),
    };
    routes['POST /boards'] = () => {
      throw new ApiError('BLOCKED_TEXT', 422, 'r');
    };
    await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText(/Board name/), 'Call 98765 43210');
    const buttons = screen.getAllByRole('button', { name: /Create board|Save/ });
    fireEvent.press(buttons.at(-1)!);
    await flush();
    expect(
      screen.getByText(
        'Remove phone numbers and links from the name or description, then save again.',
      ),
    ).toBeTruthy();
    expect(a11ySweep(screen.root)).toEqual([]);
  });
});

describe('reduced motion (D-TC-115)', () => {
  const real = AccessibilityInfo.isReduceMotionEnabled;
  const phoneAsks = (reduce: boolean) => {
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(reduce));
  };
  afterEach(() => {
    AccessibilityInfo.isReduceMotionEnabled = real;
  });
  const tileName = 'Living room, by Kavya R., not saved';
  const tile = () => (
    <IdeaTile
      image={{ uri: 'https://img.test/1.jpg', width: 800, height: 600 }}
      room="Living room"
      professional="Kavya R."
      width={180}
      onPress={() => undefined}
      onSave={() => undefined}
    />
  );

  it('the tile press scale runs only when the phone allows motion, and the reduced path renders', async () => {
    phoneAsks(false);
    const moving = await show(tile());
    expect(pressedStyle(screen.getByRole('button', { name: tileName })).transform).toEqual([
      { scale: 0.98 },
    ]);
    moving.unmount();
    phoneAsks(true);
    await show(tile());
    expect(pressedStyle(screen.getByRole('button', { name: tileName })).transform).toBeUndefined();
    expect(a11ySweep(screen.root)).toEqual([]);
  });

  it('the Studio entry card keeps still under reduced motion', async () => {
    phoneAsks(true);
    await show(<StudioEntry />);
    const entry = screen.getByRole('button', { name: /Design Studio/ });
    expect(pressedStyle(entry).transform).toBeUndefined();
    expect(a11ySweep(screen.root)).toEqual([]);
  });

  it('the toast appears and leaves without its fade under reduced motion', async () => {
    phoneAsks(true);
    const timing = jest.spyOn(Animated, 'timing');
    try {
      function Toaster() {
        const toast = useToast();
        return (
          <RNText accessibilityRole="button" onPress={() => toast('Hidden.')}>
            Go
          </RNText>
        );
      }
      await show(<Toaster />);
      fireEvent.press(screen.getByText('Go'));
      await flush();
      expect(screen.getByText('Hidden.')).toBeTruthy();
      expect(timing.mock.calls.map((c) => (c[1] as { duration: number }).duration)).toEqual([0]);
    } finally {
      timing.mockRestore();
    }
  });
});

describe('colour never alone (D-TC-115)', () => {
  it.each([
    ['sample', 'Sample'],
    ['licensed', 'Licensed'],
    ['concept', 'Concept'],
    ['product_photo', 'Product photo'],
    ['tatva_editorial', 'Tatva editorial'],
  ] as const)('the %s tag carries the words "%s" on one line', async (tag, words) => {
    await show(<KindTag tag={tag} />);
    const text = screen.getByText(words);
    expect(text.props.numberOfLines).toBe(1);
  });
});
