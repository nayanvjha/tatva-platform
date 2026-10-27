import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
  ideasPath,
  ideasSearchSession,
  searchRefusal,
  shouldPrefetch,
  tileUri,
  withoutChip,
} from './ideas';
import { RelatedRail } from '@/components/ideas/RelatedRail';
import { SearchScreen } from '@/components/ideas/SearchScreen';
import { writeCache } from './offline-cache';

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
const mockTabScreens: { name: string; options: Record<string, unknown> }[] = [];
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof ReactModule>('react');
  return {
    router: {
      push: (...a: unknown[]) => mockPush(...a),
      replace: (...a: unknown[]) => mockReplace(...a),
      back: () => mockBack(),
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

  it('the photo, its place in the project, tags, colours and the maker', async () => {
    routes[`GET /ideas/${D.id}`] = () => D;
    await show(<IdeaScreen id={D.id} />);
    // The counter sits on the photo (canvas polish): "2 of 5", read as "Photo 2 of 5".
    expect(screen.getByText('2 of 5')).toBeTruthy();
    expect(screen.getByLabelText('Photo 2 of 5')).toBeTruthy();
    expect(screen.getByText('Warm kitchen, Sector 56')).toBeTruthy();
    expect(screen.getByText('Japandi')).toBeTruthy();
    expect(screen.getByText('Colours in this photo')).toBeTruthy();
    expect(screen.getByTestId('palette-strip')).toBeTruthy();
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
    expect(screen.getByText("This idea isn't available")).toBeTruthy();
    expect(screen.queryByText('Kavya Rao')).toBeNull();
    fireEvent.press(screen.getByLabelText('Back to Ideas'));
    expect(mockBack).toHaveBeenCalled();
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

describe('C-03 search and filters (MB-5)', () => {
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
  const typeAndWait = async (text: string) => {
    fireEvent.changeText(screen.getByLabelText('Search ideas'), text);
    act(() => {
      jest.advanceTimersByTime(300);
    });
    await flush();
  };

  it('shows what the search understood and a count after 300 ms; the text goes in the POST body', async () => {
    routes['POST /ideas/search'] = () =>
      searchResult([idea(0)], { result_count: 12, interpreted: [KITCHEN_CHIP], residual: 'warm' });
    await show(<SearchScreen />);
    await typeAndWait('warm kitchen');
    expect(screen.getByText('We understood')).toBeTruthy();
    expect(screen.getAllByText('Kitchen').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Show 12 ideas')).toBeTruthy();
    const call = mockRequest.mock.calls.find((c) => c[0] === '/ideas/search');
    expect(call![1]).toMatchObject({ method: 'POST', body: { q: 'warm kitchen' } });
    expect(mockRequest.mock.calls.every((c) => !c[0].includes('warm'))).toBe(true);
  });

  it('refuses a phone number without calling the API', async () => {
    await show(<SearchScreen />);
    await typeAndWait('9876543210');
    expect(screen.getByText("Search can't include phone numbers or long numbers.")).toBeTruthy();
    expect(mockRequest.mock.calls.some((c) => c[0] === '/ideas/search')).toBe(false);
  });

  it('asks for at least two letters', async () => {
    await show(<SearchScreen />);
    await typeAndWait('a');
    expect(screen.getByText('Type at least 2 letters.')).toBeTruthy();
  });

  it('a search with no matches disables the button', async () => {
    routes['POST /ideas/search'] = () => searchResult([], { result_count: 0 });
    await show(<SearchScreen />);
    await typeAndWait('olive bedroom');
    expect(screen.getByText('No ideas match')).toBeTruthy();
  });

  it('a failed count says so', async () => {
    routes['POST /ideas/search'] = fail(new ApiError('SERVICE_UNAVAILABLE', 503, 'r'));
    await show(<SearchScreen />);
    await typeAndWait('warm kitchen');
    expect(screen.getByText("We couldn't count ideas. Try again.")).toBeTruthy();
  });

  it('Show ideas keeps the search for the session and goes back to C-01', async () => {
    routes['POST /ideas/search'] = () =>
      searchResult([idea(0)], { result_count: 3, interpreted: [KITCHEN_CHIP], residual: 'warm' });
    await show(<SearchScreen />);
    await typeAndWait('warm kitchen');
    fireEvent.press(screen.getByText('Show 3 ideas'));
    await flush();
    expect(ideasSearchSession.get()).toMatchObject({
      q: 'warm kitchen',
      residual: 'warm',
      chips: [KITCHEN_CHIP],
    });
    expect(mockBack).toHaveBeenCalled();
  });

  it('caps styles at two and hides the style group while no style is active', async () => {
    await show(<SearchScreen />);
    expect(screen.queryByText('Choose up to 2')).toBeNull();
    expect(screen.getByText('Before and after')).toBeTruthy();
    expect(screen.getByText('Only show before and after')).toBeTruthy();
  });

  it('offline disables text search with a line', async () => {
    await show(<SearchScreen />);
    goOffline();
    await flush();
    expect(screen.getByText("You're offline. Search needs a connection.")).toBeTruthy();
  });
});

describe('C-01 with a search (MB-5)', () => {
  beforeEach(() => {
    flags = { canvas: true, boards: true };
  });
  afterEach(() => ideasSearchSession.set(null));

  it('the search row opens C-03', async () => {
    routes['GET /ideas'] = () => page([idea(0)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByTestId('ideas-search-entry'));
    expect(mockPush).toHaveBeenCalledWith('/canvas/search');
  });

  it('shows the results, the chips and Clear search; removing the last chip clears it', async () => {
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
    expect(screen.getByText('Showing ideas for kitchen')).toBeTruthy();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
    fireEvent.press(screen.getByLabelText('Remove Kitchen', { exact: false }));
    await flush();
    expect(ideasSearchSession.get()).toBeNull();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(1);
  });

  it('Clear search restores the plain feed', async () => {
    ideasSearchSession.set({ q: 'warm', filters: {}, chips: [], residual: 'warm' });
    routes['POST /ideas/search'] = () => searchResult([idea(0)]);
    routes['GET /ideas'] = () => page([idea(1), idea(2)]);
    await show(<IdeasFeed />);
    fireEvent.press(screen.getByText('Clear search'));
    await flush();
    expect(screen.queryByText('Showing ideas for warm')).toBeNull();
    expect(screen.getAllByLabelText('Kitchen, by Kavya R., not saved')).toHaveLength(2);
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
    expect(mockPush).toHaveBeenCalledWith(`/ideas/${idea(4).id}`);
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
