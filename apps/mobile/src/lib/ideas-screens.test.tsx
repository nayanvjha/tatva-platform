import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type { IdeaDetail, IdeaList, Me, PortfolioImage } from '@tatva/contracts';
import type * as ReactModule from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import CanvasTab from '@/app/(tabs)/canvas';
import { IdeaTile } from '@/components/canvas/IdeaTile';
import { IdeaScreen, similarHref } from '@/components/ideas/IdeaScreen';
import { IdeasTagging, tagError } from '@/components/ideas/IdeasTagging';
import { IdeasFeed, shortName } from '@/components/ideas/IdeasFeed';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { resetAppFlags } from './boards';
import {
  IDEAS_FIRST_PAGE_CACHE,
  appendPage,
  appliedChips,
  feedQueryFor,
  ideasPath,
  ideasSearchSession,
  recentSearches,
  removeApplied,
  searchRefusal,
  shouldPrefetch,
  tileUri,
  withoutChip,
} from './ideas';
import { RelatedRail } from '@/components/ideas/RelatedRail';
import { SearchScreen } from '@/components/ideas/SearchScreen';
import { writeCache } from './offline-cache';
import { CLIENT_EVENT_PROPS } from '@tatva/contracts';
import { flushEvents, resetAnalytics } from './analytics';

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
const CAT = uuid(0x500);
const LOC = uuid(0x600);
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
const detail = (over: Partial<IdeaDetail> = {}): IdeaDetail => ({
  ...idea(1),
  styles: [{ slug: 'japandi', name: 'Japandi' }],
  colours: [
    { hex: '#c8b8a6', weight: 0.4, name: 'Warm beige' },
    { hex: '#6b4f3a', weight: 0.3, name: 'Walnut' },
    { hex: '#e9e4da', weight: 0.3, name: 'Ivory' },
  ],
  position: { index: 2, count: 5 },
  category: { id: CAT, slug: 'interior-designer', name: 'Interior designer' },
  locality: { id: LOC, slug: 'sector-56', name: 'Sector 56' },
  ...over,
});
const ideasCalls = () =>
  mockRequest.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/ideas'));

describe('Ideas data layer (MB-4 T09)', () => {
  it('builds the feed path from enums and slugs only', () => {
    expect(ideasPath()).toBe('/ideas?limit=20');
    expect(ideasPath({ rooms: ['kitchen'], styles: ['japandi', 'minimal'] }, 'abc+/=')).toBe(
      '/ideas?limit=20&room=kitchen&style=japandi&style=minimal&cursor=abc%2B%2F%3D',
    );
  });

  it('picks w400 for 1x and 2x, w800 for 3x and tablets, display when a rung is missing', () => {
    const img = ideaImage(1);
    expect(tileUri(img, { scale: 2 })).toBe(img.w400);
    expect(tileUri(img, { scale: 3 })).toBe(img.w800);
    expect(tileUri(img, { scale: 1, tablet: true })).toBe(img.w800);
    expect(tileUri({ ...img, w400: null, w800: null }, { scale: 2 })).toBe(img.display);
    expect(tileUri({ ...img, w400: null }, { scale: 2 })).toBe(img.w800);
  });

  it('asks for the next page about two screens before the end', () => {
    expect(shouldPrefetch(0, 800, 5000)).toBe(false);
    expect(shouldPrefetch(3500, 800, 5000)).toBe(true);
  });

  it('never repeats an idea when appending a page', () => {
    expect(appendPage([idea(0), idea(1)], [idea(1), idea(2)]).map((i) => i.id)).toEqual([
      idea(0).id,
      idea(1).id,
      idea(2).id,
    ]);
  });

  it('short name and the find-similar link carry no free text', () => {
    expect(shortName('Kavya Rao')).toBe('Kavya R.');
    expect(shortName('Kavya')).toBe('Kavya');
    expect(similarHref(detail())).toEqual({
      pathname: '/discover/results',
      params: { category: CAT, locality: LOC },
    });
    expect(similarHref(detail({ locality: null })).params).toEqual({ category: CAT });
  });
});

describe('C-01 Ideas feed (MB-4)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
  });

  it('shows the photos in the order the server sends; a tap opens C-02', async () => {
    routes['GET /ideas'] = () => page([idea(0), idea(1)]);
    await show(<IdeasFeed />);
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
    fireEvent.press(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')[0]!);
    expect(mockPush).toHaveBeenCalledWith(`/ideas/${idea(0).id}`);
  });

  it('boards on: each tile has Save', async () => {
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    expect(screen.getByLabelText('Save Kitchen to a board')).toBeTruthy();
  });

  it('boards off: no save control on any tile', async () => {
    flags = { canvas: true, boards: false };
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
    expect(screen.queryByLabelText('Save Kitchen to a board')).toBeNull();
  });

  it('a room chip asks the server with that room; tapping it again clears it', async () => {
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    expect(ideasCalls()).toContain('/ideas?limit=20&room=kitchen');
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20');
  });

  it('style chips appear only while a style is active and supply is not thin', async () => {
    routes['GET /taxonomy/styles'] = () => ({
      data: [{ id: uuid(0x700), slug: 'japandi', name: 'Japandi', descriptor: null }],
    });
    routes['GET /ideas'] = () => page([idea(0)], {}, { styles_active: false });
    await show(<IdeasFeed />);
    expect(screen.queryByLabelText('Japandi')).toBeNull();
    routes['GET /ideas'] = () => page([idea(0)], {}, { styles_active: true });
    await show(<IdeasFeed />);
    expect(screen.getByLabelText('Japandi')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Japandi'));
    await flush();
    expect(ideasCalls()).toContain('/ideas?limit=20&style=japandi');
  });

  it('thin supply: the "Canvas is new" notice instead of an empty grid', async () => {
    routes['GET /ideas'] = () => page([], {}, { thin_supply: true });
    await show(<IdeasFeed />);
    expect(screen.getByText('The first finished rooms are on their way.')).toBeTruthy();
  });

  it('end of feed is designed, not blank', async () => {
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    expect(screen.getByText("You've seen every idea so far.")).toBeTruthy();
  });

  it('server error: the error state with Try again, which asks again', async () => {
    routes['GET /ideas'] = fail(new ApiError('INTERNAL_ERROR', 500, 'req'));
    await show(<IdeasFeed />);
    const before = ideasCalls().length;
    routes['GET /ideas'] = () => page([idea(0)]);
    fireEvent.press(screen.getByLabelText('Try again'));
    await flush();
    expect(ideasCalls().length).toBe(before + 1);
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
  });

  it('offline: the cached first page is shown and no next page is asked for', async () => {
    writeCache(IDEAS_FIRST_PAGE_CACHE, page([idea(0)], { next_cursor: 'c1' }), new Date());
    await flush();
    routes['GET /ideas'] = fail(new NetworkError('r', false));
    await show(<IdeasFeed />);
    goOffline();
    await flush();
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
    expect(ideasCalls().filter((p) => p.includes('cursor='))).toHaveLength(0);
  });
});

describe('C-02 Idea detail (MB-4)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
  });
  const D = detail();

  it('the photo, its place in the project, tags and the maker, with no colours (D-A2-16)', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    // The counter sits on the photo (canvas polish): "2 of 5", read as "Photo 2 of 5".
    expect(screen.getByText('2 of 5')).toBeTruthy();
    expect(screen.getByLabelText('Photo 2 of 5')).toBeTruthy();
    expect(screen.getByText('Warm kitchen, Sector 56')).toBeTruthy();
    expect(screen.getByText('Japandi')).toBeTruthy();
    expect(screen.queryByText('Colours in this photo')).toBeNull();
    expect(screen.queryByTestId('palette-strip')).toBeNull();
    expect(screen.getByText('Kavya Rao')).toBeTruthy();
    // The related rail mounts below (MB-5); with no related route mocked it says it could not load.
    expect(screen.getByTestId('idea-related-rail')).toBeTruthy();
    expect(screen.queryByText('Share')).toBeNull();
  });

  it('View profile, the whole project and the find link go where they say', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    // "See the whole project" heads the project strip, drawn once the public project is read.
    const img = (n: number) => ({
      id: uuid(0x200 + n),
      file_id: uuid(0xf00 + n),
      url: `https://img.test/${n}/display`,
      width: 800,
      height: 600,
      alt: 'Kitchen',
      caption: null,
      crop: null,
      pair: null,
    });
    routes[`GET /portfolio-projects/${D.project_id}`] = () => ({
      id: D.project_id,
      title: D.project_title,
      room_type: 'kitchen',
      locality: null,
      year: 2026,
      description: null,
      ai_edited: false,
      first_published_at: T0,
      professional: {
        id: PRO.id,
        slug: PRO.slug,
        display_name: PRO.display_name,
        primary_category: { id: CAT, slug: 'interior-designer', name: 'Interior designer' },
      },
      images: [img(0), img(1), img(2)],
      cover_image_id: null,
      viewer: null,
      is_sample: false,
    });
    await show(<IdeaScreen id={D.id} />);
    fireEvent.press(screen.getByLabelText('View profile'));
    expect(mockPush).toHaveBeenLastCalledWith('/professionals/kavya-rao');
    fireEvent.press(screen.getByLabelText('See the whole project'));
    expect(mockPush).toHaveBeenLastCalledWith(`/professionals/kavya-rao/work/${D.project_id}`);
    fireEvent.press(screen.getByText('Find Interior designer professionals in Sector 56'));
    expect(mockPush).toHaveBeenLastCalledWith(similarHref(D));
  });

  it('boards on: Save', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByLabelText('Save')).toBeTruthy();
  });

  it('boards off: no Save, Message still there', async () => {
    flags = { canvas: true, boards: false };
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    expect(screen.queryByLabelText('Save')).toBeNull();
    expect(screen.getByLabelText('Message Kavya')).toBeTruthy();
  });

  it('not found (ineligible, blocked, unknown): one unavailable screen naming no one', async () => {
    routes[`GET /ideas/${D.id}`] = fail(new ApiError('IDEA_NOT_FOUND', 404, 'req'));
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByText('This idea is no longer available on Tatva.')).toBeTruthy();
    expect(screen.queryByText('Kavya Rao')).toBeNull();
    fireEvent.press(screen.getByLabelText('Back to Canvas'));
    expect(mockNavigate).toHaveBeenCalledWith('/canvas');
  });

  it('offline: says so, with no maker shown', async () => {
    routes[`GET /ideas/${D.id}`] = fail(new NetworkError('r', false));
    await show(<IdeaScreen id={D.id} />);
    expect(screen.getByText("You're offline. Connect to see this idea.")).toBeTruthy();
  });
});

describe('flag rules (MB-4)', () => {
  it('canvas off, boards on: the Canvas tab never asks for Ideas', async () => {
    flags = { canvas: false, boards: true };
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    await show(<CanvasTab />);
    expect(ideasCalls()).toHaveLength(0);
    expect(screen.queryByLabelText('Ideas, 1 of 2')).toBeNull();
  });

  it('canvas on, boards off: Ideas alone, no segment control, no save controls', async () => {
    flags = { canvas: true, boards: false };
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<CanvasTab />);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
    expect(screen.queryByLabelText('Save Kitchen to a board')).toBeNull();
  });

  it('IdeaTile without onSave draws no save control', () => {
    render(
      <IdeaTile
        image={{ uri: 'https://img.test/1', width: 4, height: 3 }}
        room="Kitchen"
        professional="Kavya R."
        width={180}
        onPress={() => undefined}
      />,
    );
    expect(screen.queryByLabelText('Save Kitchen to a board')).toBeNull();
  });
});

describe('P-14 Ideas tagging (MB-4)', () => {
  const P = uuid(0x300);
  const IMG = [{ id: uuid(0x201) }, { id: uuid(0x202) }] as PortfolioImage[];
  const STYLES = ['Japandi', 'Minimal', 'Warm modern'].map((name, n) => ({
    id: uuid(0x700 + n),
    slug: name.toLowerCase().replace(' ', '-'),
    name,
    descriptor: null,
  }));
  const tagsPath = `/professionals/me/portfolio-projects/${P}/ideas-tags`;
  const projectPath = `/professionals/me/portfolio-projects/${P}`;
  beforeEach(() => {
    flags = { canvas: true, boards: false };
    routes[`GET ${tagsPath}`] = () => ({
      style_ids: [STYLES[0]!.id],
      show_in_ideas: true,
      images: [{ id: IMG[0]!.id, room_type: 'kitchen' }],
    });
    routes['GET /taxonomy/styles'] = () => ({ data: STYLES });
    routes[`PATCH ${projectPath}`] = () => ({});
  });

  it('canvas off: nothing is drawn and nothing is asked for', async () => {
    flags = { canvas: false, boards: false };
    await show(<IdeasTagging projectId={P} images={IMG} />);
    expect(screen.queryByLabelText('Show in Ideas')).toBeNull();
    expect(mockRequest.mock.calls.some((c) => c[0] === tagsPath)).toBe(false);
  });

  it('shows the state: Show in Ideas on, "1 of 2", a room per photo', async () => {
    await show(<IdeasTagging projectId={P} images={IMG} />);
    expect(screen.getByLabelText('Show in Ideas')).toBeTruthy();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getAllByText(/Room in photo 1/)[0]).toBeTruthy();
    expect(screen.getAllByText(/Room in photo 2/)[0]).toBeTruthy();
  });

  it('a second style saves both; a third is refused before any request', async () => {
    await show(<IdeasTagging projectId={P} images={IMG} />);
    fireEvent.press(screen.getByLabelText('Minimal'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      projectPath,
      expect.objectContaining({
        method: 'PATCH',
        body: { style_ids: [STYLES[0]!.id, STYLES[1]!.id] },
      }),
    );
    expect(screen.getByText('2 of 2')).toBeTruthy();
    const patches = mockRequest.mock.calls.filter((c) => c[1]?.method === 'PATCH').length;
    fireEvent.press(screen.getByLabelText('Warm modern'));
    await flush();
    expect(mockRequest.mock.calls.filter((c) => c[1]?.method === 'PATCH').length).toBe(patches);
    expect(screen.getByText('Choose up to two styles.')).toBeTruthy();
  });

  it('Show in Ideas off saves at once; a server refusal puts it back with the reason', async () => {
    await show(<IdeasTagging projectId={P} images={IMG} />);
    fireEvent.press(screen.getByLabelText('Show in Ideas'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      projectPath,
      expect.objectContaining({ method: 'PATCH', body: { show_in_ideas: false } }),
    );
    routes[`PATCH ${projectPath}`] = fail(new ApiError('STYLE_NOT_ACTIVE', 422, 'req'));
    fireEvent.press(screen.getByLabelText('Minimal'));
    await flush();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getByText('That style is not available any more. Choose another.')).toBeTruthy();
  });

  it('maps the 422 codes to their words', () => {
    expect(tagError(new ApiError('STYLE_LIMIT', 422, 'r'))).toBe('Choose up to two styles.');
    expect(tagError(new Error('x'))).toBe("We couldn't save that. Try again.");
  });
});

// ---------------------------------------------------------------------------------------------
// MB-5 search and related (prompt 06 sections 9 and 12)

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
const KITCHEN_CHIP = { kind: 'room', slug: 'kitchen', label: 'Kitchen', source: 'exact' } as const;

describe('Ideas search data layer (MB-5)', () => {
  afterEach(() => ideasSearchSession.set(null));

  it('refuses phone numbers, too short and too long text like the API', () => {
    expect(searchRefusal('call 9876543210')).toBe('digits');
    expect(searchRefusal(' a ')).toBe('too_short');
    expect(searchRefusal('x'.repeat(101))).toBe('too_long');
    expect(searchRefusal('warm kitchen')).toBeNull();
  });

  it('removing a chip rebuilds the text from the leftover words and drops its filter', () => {
    const state = {
      q: 'mandir brass',
      filters: { room: ['pooja' as const] },
      chips: [
        { kind: 'room' as const, slug: 'pooja', label: 'Pooja room', source: 'synonym' as const },
      ],
      residual: 'brass',
    };
    expect(withoutChip(state, state.chips[0]!)).toEqual({
      q: 'brass',
      filters: { room: [] },
      chips: [],
      residual: 'brass',
    });
    expect(withoutChip({ ...state, residual: '' }, state.chips[0]!)).toBeNull();
  });

  it('a filters-only search: the feed query, applied chips and their removal', () => {
    expect(
      ideasPath(
        feedQueryFor({
          room: ['kitchen'],
          style: ['japandi'],
          category: 'modular',
          locality: ['sector-56'],
          pairs_only: true,
        }),
      ),
    ).toBe(
      '/ideas?limit=20&room=kitchen&style=japandi&category=modular&locality=sector-56&pairs_only=true',
    );
    const st = {
      q: '',
      filters: { room: ['kitchen' as const], locality: ['sector-56'], pairs_only: true },
      chips: [],
      residual: '',
      labels: { 'area:sector-56': 'Sector 56' },
    };
    expect(appliedChips(st).map((c) => c.label)).toEqual([
      'Room: Kitchen',
      'Area: Sector 56',
      'Before and after',
    ]);
    expect(removeApplied(st, 'filter:area:sector-56')?.filters.locality).toEqual([]);
    const one = { ...st, filters: { room: ['kitchen' as const] } };
    expect(removeApplied(one, 'filter:room:kitchen')).toBeNull();
  });

  it('removing the last text chip keeps sheet filters as a filters-only search', () => {
    const st = {
      q: 'kitchen',
      filters: { pairs_only: true },
      chips: [KITCHEN_CHIP],
      residual: '',
    };
    expect(appliedChips(st).map((c) => c.label)).toEqual(['Room: Kitchen', 'Before and after']);
    expect(removeApplied(st, 'chip:room:kitchen')).toMatchObject({
      q: '',
      filters: { pairs_only: true },
      chips: [],
    });
  });

  it('keeps the search for the session and tells listeners', () => {
    const seen: unknown[] = [];
    const off = ideasSearchSession.subscribe((v) => seen.push(v));
    const st = { q: 'kitchen', filters: {}, chips: [], residual: '' };
    ideasSearchSession.set(st);
    expect(ideasSearchSession.get()).toBe(st);
    off();
    ideasSearchSession.set(null);
    expect(seen).toEqual([st]);
  });
});

describe('C-03 focus page (MB-5, canvas polish)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    routes['GET /taxonomy/styles'] = () => ({
      data: [{ id: uuid(0x700), slug: 'japandi', name: 'Japandi', descriptor: null }],
    });
  });
  afterEach(() => {
    ideasSearchSession.set(null);
    recentSearches.clear();
  });
  const typeAndSubmit = async (text: string) => {
    fireEvent.changeText(screen.getByLabelText('Search ideas'), text);
    fireEvent(screen.getByLabelText('Search ideas'), 'submitEditing');
    await flush();
  };

  it('the search key sends the text in the POST body, keeps the search and goes back', async () => {
    routes['POST /ideas/search'] = () =>
      searchResult([idea(0)], { result_count: 3, interpreted: [KITCHEN_CHIP], residual: 'warm' });
    await show(<SearchScreen />);
    // No count or bronze button on the focus page: the keyboard key submits.
    expect(screen.queryByText(/Show \d+ ideas/)).toBeNull();
    await typeAndSubmit('warm kitchen');
    const call = mockRequest.mock.calls.find((c) => c[0] === '/ideas/search');
    expect(call![1]).toMatchObject({ method: 'POST', body: { q: 'warm kitchen' } });
    expect(mockRequest.mock.calls.every((c) => !c[0].includes('warm'))).toBe(true);
    expect(ideasSearchSession.get()).toMatchObject({
      q: 'warm kitchen',
      residual: 'warm',
      chips: [KITCHEN_CHIP],
    });
    expect(recentSearches.list()).toEqual(['warm kitchen']);
    expect(mockBack).toHaveBeenCalled();
  });

  it('refuses a phone number without calling the API', async () => {
    await show(<SearchScreen />);
    await typeAndSubmit('9876543210');
    expect(screen.getByText("Search can't include phone numbers or long numbers.")).toBeTruthy();
    expect(mockRequest.mock.calls.some((c) => c[0] === '/ideas/search')).toBe(false);
  });

  it('asks for at least two letters', async () => {
    await show(<SearchScreen />);
    await typeAndSubmit('a');
    expect(screen.getByText('Type at least 2 letters.')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('a failed search says so and stays', async () => {
    routes['POST /ideas/search'] = fail(new ApiError('SERVICE_UNAVAILABLE', 503, 'r'));
    await show(<SearchScreen />);
    await typeAndSubmit('warm kitchen');
    expect(screen.getByText("We couldn't search right now. Try again.")).toBeTruthy();
    expect(ideasSearchSession.get()).toBeNull();
  });

  it('recent searches: newest first, each removable, and Clear recent searches', async () => {
    recentSearches.add('pooja room');
    recentSearches.add('walnut wardrobe');
    await show(<SearchScreen />);
    expect(screen.getByText('Recent searches')).toBeTruthy();
    expect(recentSearches.list()).toEqual(['walnut wardrobe', 'pooja room']);
    fireEvent.press(screen.getByLabelText('Remove pooja room'));
    await flush();
    expect(screen.queryByText('pooja room')).toBeNull();
    fireEvent.press(screen.getByLabelText('Clear recent searches'));
    await flush();
    expect(screen.queryByText('Recent searches')).toBeNull();
  });

  it('a room suggestion without text applies at once as a filters-only search', async () => {
    await show(<SearchScreen />);
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    expect(ideasSearchSession.get()).toMatchObject({ q: '', filters: { room: ['kitchen'] } });
    expect(mockRequest.mock.calls.some((c) => c[0] === '/ideas/search')).toBe(false);
    expect(mockBack).toHaveBeenCalled();
  });

  it('a style suggestion carries its name for the applied chip', async () => {
    await show(<SearchScreen />);
    fireEvent.press(screen.getByLabelText('Japandi'));
    await flush();
    const st = ideasSearchSession.get()!;
    expect(appliedChips(st)).toEqual([{ id: 'filter:style:japandi', label: 'Style: Japandi' }]);
  });

  it('offline disables the field and chips with "Connect to search."', async () => {
    await show(<SearchScreen />);
    goOffline();
    await flush();
    expect(screen.getByText('Connect to search.')).toBeTruthy();
    expect(screen.getByLabelText('Kitchen')).toBeDisabled();
  });
});

describe('C-03 filter sheet on C-01 (canvas polish)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    jest.useFakeTimers();
    routes['GET /taxonomy/styles'] = () => ({ data: [] });
    routes['GET /taxonomy/categories'] = () => ({ data: [] });
    routes['GET /locations'] = () => ({ data: [] });
  });
  afterEach(() => {
    jest.useRealTimers();
    ideasSearchSession.set(null);
  });
  const waitCount = async () => {
    act(() => {
      jest.advanceTimersByTime(300);
    });
    await flush();
  };

  it('applies filters with no text through the feed query, with a count from the feed', async () => {
    routes['GET /ideas'] = () => page([idea(0), idea(1)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await waitCount();
    expect(screen.getByText('Filter ideas')).toBeTruthy();
    routes['GET /ideas'] = () => page([idea(0)]);
    fireEvent.press(within(screen.getAllByLabelText('Rooms').at(-1)!).getByLabelText('Kitchen'));
    await waitCount();
    // POST /ideas/search needs text, so a filters-only count asks the feed for one big page.
    expect(ideasCalls()).toContain('/ideas?limit=50&room=kitchen');
    expect(mockRequest.mock.calls.some((c) => c[0] === '/ideas/search')).toBe(false);
    fireEvent.press(screen.getByText('Show 1 idea'));
    await flush();
    expect(ideasSearchSession.get()).toMatchObject({ q: '', filters: { room: ['kitchen'] } });
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20&room=kitchen');
    // A2 T-E02: the whole result fits one page, so the line carries its count.
    expect(screen.getByText('Showing 1 Kitchen idea')).toBeTruthy();
    expect(screen.getByLabelText('Filters, 1 selected')).toBeTruthy();
    expect(screen.getByText('Room: Kitchen')).toBeTruthy();
    // Removing the last chip ends the filters-only search and the plain feed returns.
    routes['GET /ideas'] = () => page([idea(0), idea(1)]);
    fireEvent.press(screen.getByLabelText('Remove Room: Kitchen'));
    await flush();
    expect(ideasSearchSession.get()).toBeNull();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20');
  });

  it('more than a page reads "Show ideas"; nothing reads "No ideas match", disabled', async () => {
    routes['GET /ideas'] = () => page([idea(0)], { next_cursor: 'c1' });
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await waitCount();
    expect(screen.getByLabelText('Show ideas')).not.toBeDisabled();
    routes['GET /ideas'] = () => page([]);
    fireEvent.press(screen.getByLabelText('Only show before and after'));
    await waitCount();
    expect(ideasCalls()).toContain('/ideas?limit=50&pairs_only=true');
    expect(screen.getByLabelText('No ideas match')).toBeDisabled();
  });

  it('with text the sheet counts the search and keeps what it understood', async () => {
    ideasSearchSession.set({ q: 'warm', filters: {}, chips: [], residual: 'warm' });
    routes['POST /ideas/search'] = () => searchResult([idea(0)], { result_count: 7 });
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Filters'));
    await waitCount();
    expect(screen.getByText('Show 7 ideas')).toBeTruthy();
    fireEvent.press(screen.getByText('Show 7 ideas'));
    await flush();
    expect(ideasSearchSession.get()).toMatchObject({ q: 'warm', residual: 'warm' });
  });

  it('opens on the room chosen on C-01', async () => {
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    expect(screen.getByLabelText('Filters, 1 selected')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Filters, 1 selected'));
    await waitCount();
    const kitchen = () =>
      within(screen.getAllByLabelText('Rooms').at(-1)!).getByLabelText('Kitchen');
    expect(kitchen()).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
    // The sheet's own head: close, the title and Clear all.
    fireEvent.press(screen.getByLabelText('Clear all'));
    expect(kitchen()).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: false }),
    );
  });
});

describe('C-01 hero, chips and search (canvas polish)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    routes['GET /ideas'] = () => page([idea(0)]);
  });
  afterEach(() => ideasSearchSession.set(null));

  it('the hero: eyebrow, display, promise, arch photo; Create a board opens B-03', async () => {
    await show(<IdeasFeed hero />);
    expect(screen.getByText('Ideas from real homes')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Canvas' })).toBeTruthy();
    expect(screen.getByText(/Rooms finished by verified professionals in Gurugram/)).toBeTruthy();
    const arch = screen.getByTestId('canvas-hero-arch');
    expect(arch).toHaveStyle({ width: 132, height: 176 });
    expect(screen.queryByLabelText('Design with Tatva AI')).toBeNull();
    fireEvent.press(screen.getByLabelText('Create a board'));
    expect(mockPush).toHaveBeenCalledWith('/boards/new');
  });

  it('boards off: no Create a board; ai on: Design with Tatva AI', async () => {
    flags = Object.assign({ canvas: true, boards: false }, { ai: true });
    await show(<IdeasFeed hero />);
    expect(screen.queryByLabelText('Create a board')).toBeNull();
    expect(screen.getByLabelText('Design with Tatva AI')).toBeTruthy();
  });

  it('"How ideas are ordered" opens the published sentence with Done', async () => {
    await show(<IdeasFeed hero />);
    fireEvent.press(screen.getByLabelText('How ideas are ordered'));
    expect(screen.getByText(/No one pays to appear higher/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Done'));
    await flush();
    expect(screen.queryByText(/No one pays to appear higher/)).toBeNull();
  });

  it('room chips start with All selected; All goes back to the whole feed', async () => {
    await show(<IdeasFeed />);
    const all = () => screen.getByLabelText('All');
    expect(all()).toHaveProp('accessibilityState', expect.objectContaining({ selected: true }));
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20&room=kitchen');
    // Single choice: another room is never disabled while one is chosen.
    expect(screen.getByLabelText('Bedroom')).not.toBeDisabled();
    fireEvent.press(all());
    await flush();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20');
  });

  it('the search row opens C-03', async () => {
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Search ideas'));
    expect(mockPush).toHaveBeenCalledWith('/canvas/search');
  });

  it('a text search: the summary, its chips as "Room: Kitchen", removing the last clears it', async () => {
    ideasSearchSession.set({
      q: 'kitchen',
      filters: { room: ['kitchen'] },
      chips: [KITCHEN_CHIP],
      residual: '',
    });
    routes['POST /ideas/search'] = () =>
      searchResult([idea(0), idea(1)], { interpreted: [KITCHEN_CHIP] });
    routes['GET /ideas'] = () => page([idea(2)]);
    await show(<IdeasFeed />);
    expect(screen.getByText('Showing 2 Kitchen ideas')).toBeTruthy();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
    expect(screen.getByLabelText('Filters, 1 selected')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Remove Room: Kitchen'));
    await flush();
    expect(ideasSearchSession.get()).toBeNull();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(1);
  });

  it('Clear search restores the plain feed', async () => {
    ideasSearchSession.set({ q: 'warm', filters: {}, chips: [], residual: 'warm' });
    routes['POST /ideas/search'] = () => searchResult([idea(0)]);
    routes['GET /ideas'] = () => page([idea(1), idea(2)]);
    await show(<IdeasFeed />);
    // A2 T-E02: a text match with nothing understood draws no chip row and no Clear search.
    expect(screen.getByText('Showing 1 idea for warm')).toBeTruthy();
    expect(screen.queryByText('Clear search')).toBeNull();
    act(() => ideasSearchSession.set(null));
    await flush();
    expect(screen.queryByText('Showing 1 idea for warm')).toBeNull();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
  });

  it('offline: hero actions, search, filters and chips are disabled, each with its reason', async () => {
    writeCache(IDEAS_FIRST_PAGE_CACHE, page([idea(0)]), new Date());
    await flush();
    routes['GET /ideas'] = fail(new NetworkError('r', false));
    await show(<IdeasFeed hero />);
    goOffline();
    await flush();
    expect(screen.getByLabelText('Create a board')).toBeDisabled();
    expect(screen.getByText('Connect to continue.')).toBeTruthy();
    expect(screen.getByLabelText('Search ideas')).toBeDisabled();
    expect(screen.getByText('Connect to search.')).toBeTruthy();
    expect(screen.getByLabelText('Filters')).toBeDisabled();
    expect(screen.getByLabelText('Kitchen')).toBeDisabled();
    expect(screen.getByText(/^Last updated /)).toBeTruthy();
  });

  it('a restart that does not change the query still reloads (no endless skeleton)', async () => {
    jest.useFakeTimers();
    routes['GET /taxonomy/styles'] = () => ({ data: [] });
    routes['GET /taxonomy/categories'] = () => ({ data: [] });
    routes['GET /locations'] = () => ({ data: [] });
    try {
      await show(<IdeasFeed />);
      const before = ideasCalls().filter((p) => p === '/ideas?limit=20').length;
      // "Show ideas" with no filters chosen and nothing active before.
      fireEvent.press(screen.getByLabelText('Filters'));
      act(() => {
        jest.advanceTimersByTime(300);
      });
      await flush();
      fireEvent.press(screen.getByText('Show 1 idea'));
      await flush();
      expect(ideasCalls().filter((p) => p === '/ideas?limit=20').length).toBe(before + 1);
      expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
      // A chip removal that matches nothing hands back the same search: it reloads too.
      const st = { q: '', filters: { pairs_only: true }, chips: [], residual: '' };
      act(() => ideasSearchSession.set(st));
      await flush();
      act(() => ideasSearchSession.set(removeApplied(st, 'chip:room:nowhere')));
      await flush();
      expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('end of feed: Browse professionals opens H-31 and the feed stays; Clear filters when filtered', async () => {
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Browse professionals'));
    expect(mockPush).toHaveBeenCalledWith('/discover/results');
    expect(screen.getByLabelText('Kitchen, by Kavya R., not saved')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    fireEvent.press(screen.getByLabelText('Clear filters'));
    await flush();
    expect(ideasCalls().at(-1)).toBe('/ideas?limit=20');
    expect(screen.getByLabelText('All')).toHaveProp(
      'accessibilityState',
      expect.objectContaining({ selected: true }),
    );
  });

  it('thin supply: Browse professionals opens H-31', async () => {
    routes['GET /ideas'] = () => page([], {}, { thin_supply: true });
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByLabelText('Browse professionals'));
    expect(mockPush).toHaveBeenCalledWith('/discover/results');
  });

  it('an older first page arriving late never replaces the newer one', async () => {
    const pending: ((v: IdeaList) => void)[] = [];
    routes['GET /ideas'] = () => new Promise<IdeaList>((resolve) => pending.push(resolve));
    await show(<IdeasFeed hero />);
    const hero = screen.getByTestId('canvas-hero');
    fireEvent.press(screen.getByLabelText('Kitchen'));
    await flush();
    expect(pending).toHaveLength(2);
    act(() => pending[1]!(page([idea(1)])));
    await flush();
    act(() => pending[0]!(page([idea(0), idea(2), idea(3)])));
    await flush();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(1);
    // The header lives in the list in every state: the hero was never remounted.
    expect(screen.getByTestId('canvas-hero')).toBe(hero);
  });

  it('scrolling past the hero pins the segments and search; chips return on the way up', async () => {
    await show(<CanvasTab />);
    expect(screen.queryByTestId('ideas-pinned')).toBeNull();
    // The segments sit 350 down the list header (under the hero).
    fireEvent(screen.getByTestId('ideas-stick-anchor'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 350, width: 390, height: 140 } },
    });
    const list = screen.getByLabelText('Ideas');
    const scrollTo = (y: number) =>
      fireEvent.scroll(list, {
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 390, height: 4000 },
          layoutMeasurement: { width: 390, height: 844 },
        },
      });
    scrollTo(600);
    await flush();
    expect(screen.getByTestId('ideas-pinned')).toBeTruthy();
    // The AppBar gains the tab word, "Ideas" since EC-019 (D-EC-11); the hero keeps "Canvas".
    expect(screen.getAllByText('Ideas', { includeHiddenElements: true }).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Canvas', { includeHiddenElements: true })).toHaveLength(1);
    expect(within(screen.getByTestId('ideas-pinned')).queryByLabelText('Rooms')).toBeNull();
    scrollTo(550);
    await flush();
    expect(within(screen.getByTestId('ideas-pinned')).getByLabelText('Rooms')).toBeTruthy();
    scrollTo(0);
    await flush();
    expect(screen.queryByTestId('ideas-pinned')).toBeNull();
  });
});

describe('C-02 related rail (MB-5)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
  });
  const SEED = uuid(0x777);

  it('shows up to eight tiles under its heading; a tap pushes that idea', async () => {
    routes[`GET /ideas/${SEED}/related`] = () => ({
      data: [idea(3), idea(4)],
      seed_id: SEED,
      tiers_used: [0],
    });
    await show(<RelatedRail id={SEED} />);
    expect(screen.getByText('Related ideas')).toBeTruthy();
    expect(screen.getByText('Same room first, then the same style, trade and area.')).toBeTruthy();
    fireEvent.press(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')[1]!);
    expect(mockPush).toHaveBeenCalledWith(`/ideas/${idea(4).id}?depth=2`);
  });

  it('hides itself entirely when there is nothing related or the rail is off', async () => {
    routes[`GET /ideas/${SEED}/related`] = () => ({ data: [], seed_id: SEED, tiers_used: [] });
    await show(<RelatedRail id={SEED} />);
    expect(screen.queryByTestId('idea-related-rail')).toBeNull();
  });

  it('shows a skeleton while loading', async () => {
    routes[`GET /ideas/${SEED}/related`] = () => new Promise(() => undefined);
    await show(<RelatedRail id={SEED} />);
    expect(screen.getAllByTestId('idea-related-skeleton')).toHaveLength(4);
  });

  it('a failure says so with a retry, offline says connect', async () => {
    let n = 0;
    routes[`GET /ideas/${SEED}/related`] = () => {
      n += 1;
      if (n === 1) throw new ApiError('SERVICE_UNAVAILABLE', 503, 'r');
      return { data: [idea(3)], seed_id: SEED, tiers_used: [0] };
    };
    await show(<RelatedRail id={SEED} />);
    expect(screen.getByText("Couldn't load related ideas.")).toBeTruthy();
    fireEvent.press(screen.getByText('Try again'));
    await flush();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(1);
    routes[`GET /ideas/${uuid(0x778)}/related`] = fail(new NetworkError('r', false));
    await show(<RelatedRail id={uuid(0x778)} />);
    expect(screen.getByText('Connect to see related ideas.')).toBeTruthy();
  });
});

describe('A2 analytics and the Message path (phase 9.1)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
    resetAnalytics();
    routes['POST /events'] = () => ({ results: [] });
  });
  /** The events sent so far, each checked against the strict catalogue (no free text gets through). */
  const sent = async () => {
    await act(async () => {
      await flushEvents();
    });
    return mockRequest.mock.calls
      .filter(([p]) => p === '/events')
      .flatMap(([, o]) => (o!.body as { events: { name: string; props: object }[] }).events)
      .map((e) => {
        const schema = (CLIENT_EVENT_PROPS as Record<string, { parse: (v: unknown) => unknown }>)[
          e.name
        ]!;
        schema.parse(e.props);
        return e;
      });
  };

  it('C-03 sheet: ideas_filter_applied carries counts per group, never the values', async () => {
    jest.useFakeTimers();
    try {
      routes['GET /taxonomy/styles'] = () => ({ data: [] });
      routes['GET /taxonomy/categories'] = () => ({ data: [] });
      routes['GET /locations'] = () => ({ data: [] });
      routes['GET /ideas'] = () => page([idea(0)]);
      await show(<IdeasFeed />);
      fireEvent.press(screen.getByLabelText('Filters'));
      act(() => {
        jest.advanceTimersByTime(300);
      });
      await flush();
      fireEvent.press(within(screen.getAllByLabelText('Rooms').at(-1)!).getByLabelText('Kitchen'));
      act(() => {
        jest.advanceTimersByTime(300);
      });
      await flush();
      fireEvent.press(screen.getByText('Show 1 idea'));
      await flush();
      const events = await sent();
      const applied = events.find((e) => e.name === 'ideas_filter_applied')!;
      expect(applied.props).toEqual({
        room_count: 1,
        style_count: 0,
        trade_count: 0,
        area_count: 0,
        pairs_only: false,
        with_text: false,
      });
      expect(JSON.stringify(applied)).not.toContain('kitchen');
    } finally {
      jest.useRealTimers();
      act(() => ideasSearchSession.set(null));
    }
  });

  it('C-01: ideas_end_reached once the last page arrives, with the number of pages', async () => {
    routes['GET /ideas'] = () =>
      String(mockRequest.mock.calls.at(-1)?.[0]).includes('cursor=')
        ? page([idea(1)])
        : page([idea(0)], { next_cursor: 'c1' });
    await show(<IdeasFeed />);
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    await flush();
    expect(ideasCalls().some((p) => p.includes('cursor=c1'))).toBe(true);
    const ends = (await sent()).filter((e) => e.name === 'ideas_end_reached');
    expect(ends.map((e) => e.props)).toEqual([{ scope: 'feed', pages: 2 }]);
  });

  it('C-02 Message opens M-03 for that professional, carrying the idea id only (D-A2-13)', async () => {
    const D = detail();
    routes[`GET /ideas/${D.id}`] = () => D;
    mockPush.mockClear();
    await show(<IdeaScreen id={D.id} />);
    fireEvent.press(screen.getByLabelText('Message Kavya'));
    await flush();
    expect(mockPush).toHaveBeenCalledWith(`/messages/new/kavya-rao?from=idea&idea=${D.id}`);
  });
});
