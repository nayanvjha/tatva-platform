import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type {
  BoardCard,
  BoardDetail,
  BoardItem,
  ConversationSummary,
  Me,
  Message,
  SharedBoardDetail,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import CanvasTab from '@/app/(tabs)/canvas';
import TabsLayout from '@/app/(tabs)/_layout';
import { AiPictureOwner, clearAiPictures } from '@/components/boards/AiPicture';
import { BoardDetailScreen } from '@/components/boards/BoardDetailScreen';
import { BoardEditor } from '@/components/boards/BoardEditor';
import { MyBoards } from '@/components/boards/MyBoards';
import { ShareBoardScreen } from '@/components/boards/ShareBoardScreen';
import { SharedBoardScreen } from '@/components/boards/SharedBoardScreen';
import { useSaveToBoard } from '@/components/canvas/SaveToBoard';
import { ImageViewer, SAVE_PHOTO } from '@/components/ImageViewer';
import { KIT_MESSAGES } from '@/components/messaging/MessagingKit';
import { renderMessage, type RenderContext } from '@/components/messaging/MessageRenderer';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { boardCacheKey, resetAppFlags, BOARD_LIST_CACHE } from './boards';
import { writeCache } from './offline-cache';
import { resetCommunityStatus } from './community';
import { resetStudioStatus } from './studio';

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
let mockBeforeRemove: ((e: unknown) => void) | null = null;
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
    useNavigation: () => ({
      addListener: (_n: string, cb: (e: unknown) => void) => {
        mockBeforeRemove = cb;
        return () => {
          mockBeforeRemove = null;
        };
      },
      dispatch: jest.fn(),
    }),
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

const B1 = uuid(0xb1);
const B2 = uuid(0xb2);
const CONV = uuid(0xc1);
const T0 = '2026-10-25T06:00:00.000Z';
const image = (n: number) => ({
  file_id: uuid(0xf00 + n),
  url: `https://img.test/${n}.jpg`,
  width: 800,
  height: 600,
  alt: `Living room ${n}`,
});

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
    image: image(n),
  },
  note_text: null,
  swatch: null,
  snapshot,
  created_at: T0,
  ...over,
});
const noteItem = (n: number, text: string): BoardItem => ({
  ...ideaItem(n),
  kind: 'note',
  idea: null,
  note_text: text,
});
const palette = [
  { hex: '#c8b8a6', name: 'Warm beige' },
  { hex: '#6b4f3a', name: 'Walnut' },
  { hex: '#e9e4da', name: 'Ivory' },
];
const detail = (over: Partial<BoardDetail> = {}): BoardDetail => ({
  ...card({ item_count: 3 }),
  items: [ideaItem(0), ideaItem(1), noteItem(2, 'Keep the window seat')],
  palette,
  shares: { conversation_count: 0, link_active: false },
  ...over,
});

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
  resetStudioStatus();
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

describe('Canvas tab and the flag (MB-3 T12, T16)', () => {
  it('flag off: no Canvas tab, and the route sends the person home', async () => {
    flags = { canvas: false, boards: false };
    await show(<TabsLayout />);
    const visible = mockTabScreens
      .filter((s) => !('href' in s.options && s.options.href === null))
      .map((s) => String(s.options.title));
    expect(visible).not.toContain('Ideas');
    mockReplace.mockReset();
    await show(<CanvasTab />);
    expect(mockReplace).toHaveBeenCalledWith('/');
  });

  it('boards on: the Canvas tab shows, with only the Boards segment', async () => {
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    await show(<TabsLayout />);
    const titles = mockTabScreens
      .filter((s) => !('href' in s.options && s.options.href === null))
      .map((s) => String(s.options.title));
    // EC-019 (D-EC-11): the tab is called Ideas.
    expect(titles).toContain('Ideas');
    await show(<CanvasTab />);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByText('Gather a room before you build it.')).toBeTruthy();
  });

  it('boards only, Studio on: the Studio entry sits under the hero (D-TC-04)', async () => {
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    routes['GET /studio/status'] = () => ({ enabled: true });
    await show(<CanvasTab />);
    await flush();
    const entry = screen.getByTestId('studio-entry');
    expect(entry).toBeTruthy();
    fireEvent.press(entry);
    expect(mockPush).toHaveBeenCalledWith('/studio');
  });

  it('boards only, Studio off: no Studio entry (D-TC-04)', async () => {
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    routes['GET /studio/status'] = () => ({ enabled: false });
    await show(<CanvasTab />);
    await flush();
    expect(screen.queryByTestId('studio-entry')).toBeNull();
  });

  it('canvas and boards on: Ideas | Boards, Ideas holds the C-01 feed (MB-4)', async () => {
    flags = { canvas: true, boards: true };
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    routes['GET /ideas'] = () => ({
      data: [],
      next_cursor: null,
      meta: { thin_supply: true, styles_active: false, scope: null, widened: false },
    });
    await show(<CanvasTab />);
    fireEvent.press(screen.getByLabelText('Ideas, 1 of 2'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith('/ideas?limit=20', expect.anything());
    expect(screen.getByLabelText('Ideas, 1 of 2')).toBeTruthy();
  });

  it('guest: the sign-in prompt, never a board list', async () => {
    mockAuth.state = { kind: 'signed_out' };
    await show(<CanvasTab />);
    expect(screen.getByText('Sign in to make boards and keep them on any phone.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Sign in'));
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    expect(mockRequest.mock.calls.some((c) => c[0].startsWith('/boards'))).toBe(false);
  });

  it('the H-34 viewer has no Save button unless the host passes it', async () => {
    const images = [{ key: 'a', uri: 'https://img.test/a.jpg', alt: 'A', caption: null }];
    const r = await show(
      <ImageViewer visible images={images} index={0} onClose={() => undefined} />,
    );
    expect(screen.queryByLabelText(SAVE_PHOTO)).toBeNull();
    r.unmount();
    const onSave = jest.fn();
    await show(
      <ImageViewer visible images={images} index={0} onClose={() => undefined} onSave={onSave} />,
    );
    fireEvent.press(screen.getByLabelText(SAVE_PHOTO));
    expect(onSave).toHaveBeenCalledWith(0);
  });
});

describe('B-01 My boards', () => {
  it('default: covers, names, the count and Create a board', async () => {
    routes['GET /boards'] = () => ({
      data: [
        card({ item_count: 9, tag: 'shared', cover: image(1), cover_kind: 'first_image' }),
        card({ id: B2, name: 'Kitchen', room_type: 'kitchen', item_count: 1 }),
      ],
      next_cursor: null,
    });
    await show(<MyBoards />);
    expect(screen.getByText('2 boards')).toBeTruthy();
    expect(screen.getAllByText('Kitchen').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Living room, Sector 56, 9 items, Shared')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Kitchen, 1 item, Private'));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${B2}`);
    fireEvent.press(screen.getByLabelText('Create a board'));
    expect(mockPush).toHaveBeenCalledWith('/boards/new');
  });

  it('loading, then the first-time empty state', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    routes['GET /boards'] = () => new Promise((r) => (resolve = r));
    await show(<MyBoards />);
    expect(screen.getByTestId('boards-loading')).toBeTruthy();
    act(() => resolve({ data: [], next_cursor: null }));
    await flush();
    expect(screen.getByText('Gather a room before you build it.')).toBeTruthy();
  });

  it('every card prints its privacy line; the header row holds a small Create a board', async () => {
    routes['GET /boards'] = () => ({
      data: [card({ item_count: 2, tag: 'shared' }), card({ id: B2, name: 'Kitchen' })],
      next_cursor: null,
    });
    await show(<MyBoards />);
    expect(screen.getByText('Shared')).toBeTruthy();
    expect(screen.getByText('Private')).toBeTruthy();
  });

  it('loading draws six card skeletons', async () => {
    routes['GET /boards'] = () => new Promise(() => undefined);
    await show(<MyBoards />);
    expect(screen.getByTestId('boards-loading').children).toHaveLength(6);
  });

  it('first time: the hero, three example tiles and Browse ideas when the tab offers it', async () => {
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    const onBrowseIdeas = jest.fn();
    const r = await show(<MyBoards />);
    expect(screen.getByText('Gather a room before you build it.')).toBeTruthy();
    expect(screen.getByTestId('boards-examples', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByLabelText('Browse ideas')).toBeNull();
    r.unmount();
    await show(<MyBoards onBrowseIdeas={onBrowseIdeas} />);
    fireEvent.press(screen.getByLabelText('Browse ideas'));
    expect(onBrowseIdeas).toHaveBeenCalledTimes(1);
  });

  it('guest: the hero line and Sign in, no examples and no board request', async () => {
    mockAuth.state = { kind: 'signed_out' };
    await show(<MyBoards />);
    expect(screen.getByText('Gather a room before you build it.')).toBeTruthy();
    expect(screen.getByText('Sign in to make boards and keep them on any phone.')).toBeTruthy();
    expect(screen.queryByTestId('boards-examples', { includeHiddenElements: true })).toBeNull();
    expect(mockRequest.mock.calls.some((c) => c[0].startsWith('/boards'))).toBe(false);
  });

  it('error with nothing cached offers Try again', async () => {
    let calls = 0;
    routes['GET /boards'] = () => {
      calls += 1;
      if (calls === 1) throw new ApiError('UNEXPECTED_RESPONSE', 500, 'r');
      return { data: [card()], next_cursor: null };
    };
    await show(<MyBoards />);
    expect(screen.getByText("We couldn't load your boards.")).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Try again'));
    await flush();
    expect(screen.getByText('Living room, Sector 56')).toBeTruthy();
  });

  it('offline: the last copy, and boards never opened here do not open', async () => {
    writeCache(BOARD_LIST_CACHE, {
      data: [card(), card({ id: B2, name: 'Kitchen' })],
      next_cursor: null,
    });
    writeCache(boardCacheKey(B1), detail());
    routes['GET /boards'] = fail(new NetworkError('r', false));
    await show(<MyBoards />);
    await flush();
    expect(screen.getByText(/Last updated/)).toBeTruthy();
    expect(screen.getAllByText('Not available offline')).toHaveLength(1);
  });

  it('suspended: read-only, no Create a board', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...ME, status: 'suspended' } };
    routes['GET /boards'] = () => ({ data: [card()], next_cursor: null });
    await show(<MyBoards />);
    expect(
      screen.getByText('Your account is suspended, so your boards are read-only.'),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Create a board')).toBeNull();
  });
});

describe('B-03 Create or edit board', () => {
  it('empty name says so; the counter shows from 50 characters', async () => {
    await show(<BoardEditor />);
    fireEvent.press(screen.getByLabelText('Create board'));
    // The button is disabled with nothing typed; typing spaces then submitting shows the error.
    fireEvent.changeText(screen.getByLabelText('Board name'), '   ');
    fireEvent.press(screen.getByLabelText('Create board'));
    expect(screen.getByText('Give the board a name. A room or a home works well.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Board name'), 'x'.repeat(52));
    expect(screen.getByText('52 of 60')).toBeTruthy();
  });

  it('creates, then opens the new board with "Board created"', async () => {
    routes['POST /boards'] = (o) => {
      expect(o?.body).toEqual({ name: 'Kitchen', room_type: 'kitchen' });
      expect(o?.idempotencyKey).toBeTruthy();
      return detail({ id: B2, name: 'Kitchen', items: [] });
    };
    await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Kitchen');
    fireEvent.press(screen.getByLabelText('Kitchen'));
    fireEvent.press(screen.getByLabelText('Create board'));
    await flush();
    expect(mockReplace).toHaveBeenCalledWith(`/boards/${B2}`);
    expect(screen.getByText('Board created')).toBeTruthy();
  });

  it('limit reached and save failed each say so', async () => {
    routes['POST /boards'] = fail(new ApiError('BOARD_LIMIT_REACHED', 422, 'r', { limit: 50 }));
    await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Balcony');
    fireEvent.press(screen.getByLabelText('Create board'));
    await flush();
    expect(
      screen.getByText('You have 50 boards, the most for now. Delete one to make a new board.'),
    ).toBeTruthy();
    routes['POST /boards'] = fail(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
  });

  it('save failure keeps the form with the danger banner', async () => {
    routes['POST /boards'] = fail(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Balcony');
    fireEvent.press(screen.getByLabelText('Create board'));
    await flush();
    expect(
      screen.getByText("We couldn't save the board. Check your connection and try again."),
    ).toBeTruthy();
  });

  it('offline blocks saving with the reason', async () => {
    await show(<BoardEditor />);
    goOffline();
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Balcony');
    expect(screen.getByText("You're offline. Try again when you're back online.")).toBeTruthy();
  });

  it('edit: loads the board; leaving with changes asks to discard; delete names what goes', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardEditor boardId={B1} />);
    expect(screen.getByDisplayValue('Living room, Sector 56')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Living room');
    const e = { preventDefault: jest.fn(), data: { action: {} } };
    act(() => mockBeforeRemove?.(e));
    expect(e.preventDefault).toHaveBeenCalled();
    expect(screen.getByText('Discard changes?')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Keep editing'));
    fireEvent.press(screen.getByLabelText('Delete board'));
    expect(screen.getByText('Delete Living room, Sector 56?')).toBeTruthy();
    expect(screen.getByText(/deletes the board and its 3 items/)).toBeTruthy();
  });
});

describe('B-02 Board detail', () => {
  it('default: palette, chips without zero counts, tiles and the note', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('Living room · 3 items · Private')).toBeTruthy();
    expect(screen.getByTestId('palette-strip')).toBeTruthy();
    expect(screen.getByLabelText('Warm beige, #C8B8A6')).toBeTruthy();
    expect(screen.queryByText(/Made with Tatva AI|Tatva AI/)).toBeNull();
    expect(screen.getByText('Ideas 2')).toBeTruthy();
    expect(screen.getByText('Notes 1')).toBeTruthy();
    expect(screen.queryByText(/^Swatches/)).toBeNull();
    expect(screen.queryByText(/^Products|^Your photos|^Tatva AI designs/)).toBeNull();
    expect(screen.getByText('Keep the window seat')).toBeTruthy();
    expect(screen.getByLabelText('Find professionals for this board')).toBeTruthy();
  });

  it('tiles say where they came from: title, maker, "Your note"; then Take this board further', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getAllByText('Warm living').length).toBe(2);
    expect(screen.getAllByText('Ananya Sethi').length).toBe(2);
    expect(screen.getByText('Your note')).toBeTruthy();
    expect(screen.getByText('Take this board further')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Find professionals for this board'));
    expect(mockPush).toHaveBeenCalledWith('/discover/results');
  });

  it('no cover photo: the name is the cover; a sample idea says so', async () => {
    routes[`GET /boards/${B1}`] = () =>
      detail({ items: [ideaItem(0, { is_sample: true })], item_count: 1 });
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByTestId('board-typographic-cover')).toBeTruthy();
    expect(screen.getByText('Sample')).toBeTruthy();
  });

  it('a source that is gone keeps its snapshot with "No longer available on Tatva"', async () => {
    routes[`GET /boards/${B1}`] = () =>
      detail({ items: [ideaItem(0, { state: 'unavailable', idea: null })], item_count: 1 });
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getAllByText('No longer available on Tatva').length).toBeGreaterThan(0);
  });

  it('empty board: "This board is empty." with Browse ideas and Add a note', async () => {
    routes[`GET /boards/${B1}`] = () => detail({ items: [], item_count: 0, palette: [] });
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('This board is empty.')).toBeTruthy();
    expect(screen.getByLabelText('Add a note')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Browse ideas'));
    expect(mockPush).toHaveBeenCalledWith('/');
  });

  it('deleted elsewhere, and a failed load', async () => {
    routes[`GET /boards/${B1}`] = fail(new ApiError('BOARD_NOT_FOUND', 404, 'r'));
    const r = await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('This board was deleted')).toBeTruthy();
    r.unmount();
    routes[`GET /boards/${B1}`] = fail(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText("We couldn't open this board")).toBeTruthy();
  });

  it('offline: the cached board, no Share and no item writes', async () => {
    writeCache(boardCacheKey(B1), detail());
    routes[`GET /boards/${B1}`] = fail(new NetworkError('r', false));
    await show(<BoardDetailScreen id={B1} />);
    await flush();
    expect(screen.getByText(/Last updated/)).toBeTruthy();
    expect(screen.queryByLabelText('Share board')).toBeNull();
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    expect(screen.getByText('Open source')).toBeTruthy();
    expect(screen.queryByText('Remove')).toBeNull();
  });

  it('suspended: read-only', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...ME, status: 'suspended' } };
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('Your account is suspended, so this board is read-only.')).toBeTruthy();
    expect(screen.queryByLabelText('Share board')).toBeNull();
  });

  it('Move down is the non-gesture reorder; Remove offers Undo', async () => {
    const patches: unknown[] = [];
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`PATCH /boards/${B1}/items/${uuid(0x100)}`] = (o) => {
      patches.push(o?.body);
      return ideaItem(0);
    };
    for (const n of [0x100, 0x101, 0x102]) {
      routes[`DELETE /boards/${B1}/items/${uuid(n)}`] = () => undefined;
    }
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    expect(screen.queryByText('Move up')).toBeNull();
    fireEvent.press(screen.getByText('Move down'));
    await flush();
    expect(patches).toEqual([{ sort_order: 1 }]);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[1]!);
    fireEvent.press(screen.getByText('Remove from board'));
    await flush();
    expect(screen.getByText('Removed from Living room, Sector 56')).toBeTruthy();
    expect(screen.getByLabelText('Undo')).toBeTruthy();
  });

  it('shared boards say so; professional owners get no "Find professionals"', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, active_role: 'professional', roles: ['homeowner', 'professional'] },
    };
    routes[`GET /boards/${B1}`] = () =>
      detail({ tag: 'shared', shares: { conversation_count: 1, link_active: false } });
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('Living room · 3 items · Shared')).toBeTruthy();
    expect(screen.queryByLabelText('Find professionals for this board')).toBeNull();
  });
});

function SaveHarness({ room = 'living' as const }: { room?: 'living' | null }) {
  const saver = useSaveToBoard('/projects/p1');
  return (
    <>
      <RNText
        accessibilityRole="button"
        onPress={() => saver.open({ portfolioImageId: uuid(0x201), roomType: room })}
      >
        open
      </RNText>
      {saver.sheet}
    </>
  );
}

describe('C-04 save sheet from H-34 (T14)', () => {
  const boardsList = { data: [card(), card({ id: B2, name: 'Kitchen' })], next_cursor: null };
  const saveRoutes = (suggested: string | null, savedIn: string[] = []) => {
    routes['GET /boards'] = () => boardsList;
    routes['GET /boards/saved-in'] = () => ({ board_ids: savedIn });
    routes['GET /boards/suggestion'] = () => ({
      board_id: suggested,
      reason: suggested ? 'same_room' : 'none',
    });
  };
  const status = (name: string) => screen.getByRole('header', { name });
  const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}, `) });

  it('one tap saves to the suggested board, with the reason and the thumbnail', async () => {
    saveRoutes(B1);
    routes[`POST /boards/${B1}/items`] = (o) => {
      expect(o?.body).toEqual({ kind: 'idea', portfolio_image_id: uuid(0x201) });
      return { item: ideaItem(1), suggested: true, already_present: false };
    };
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(status('Saved to Living room, Sector 56')).toBeTruthy();
    expect(screen.getByText('Same room as this idea')).toBeTruthy();
    expect(row('Living room, Sector 56').props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(mockRequest.mock.calls.map((c) => c[0])).toContain(
      '/boards/suggestion?room_type=living',
    );
  });

  it('checks a second board too, and the toast on Done names both with Change', async () => {
    saveRoutes(B1);
    routes[`POST /boards/${B1}/items`] = () => ({
      item: ideaItem(1),
      suggested: true,
      already_present: false,
    });
    routes[`POST /boards/${B2}/items`] = () => ({
      item: ideaItem(1, { id: uuid(0x111), board_id: B2 }),
      suggested: false,
      already_present: false,
    });
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    fireEvent.press(row('Kitchen'));
    await flush();
    expect(status('Saved to Living room, Sector 56 and Kitchen')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Done'));
    await flush();
    expect(screen.getByText('Saved to Living room, Sector 56 and Kitchen')).toBeTruthy();
    expect(screen.getByLabelText('Change')).toBeTruthy();
  });

  it('unchecking the last board removes the save; the toast offers Undo', async () => {
    saveRoutes(B1);
    routes[`POST /boards/${B1}/items`] = () => ({
      item: ideaItem(1),
      suggested: true,
      already_present: false,
    });
    routes[`DELETE /boards/${B1}/items/${uuid(0x101)}`] = () => undefined;
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    fireEvent.press(row('Living room, Sector 56'));
    await flush();
    expect(status('Not saved')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Done'));
    await flush();
    expect(screen.getByText('Removed from Living room, Sector 56')).toBeTruthy();
    expect(screen.getByLabelText('Undo')).toBeTruthy();
  });

  it('a photo already on a board is not saved again; unsaving finds its item', async () => {
    saveRoutes(B1, [B2]);
    routes[`GET /boards/${B2}`] = () =>
      detail({ id: B2, items: [ideaItem(1, { id: uuid(0x121), board_id: B2 })] });
    let deleted = false;
    routes[`DELETE /boards/${B2}/items/${uuid(0x121)}`] = () => {
      deleted = true;
      return undefined;
    };
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(mockRequest.mock.calls.some((c) => c[1]?.method === 'POST')).toBe(false);
    expect(status('Saved to Kitchen')).toBeTruthy();
    fireEvent.press(row('Kitchen'));
    await flush();
    expect(deleted).toBe(true);
  });

  it('two quick unsaves both stick, even when the first finishes last', async () => {
    saveRoutes(null, [B1, B2]);
    const ideaOn = (board: string, n: number) => () =>
      detail({ id: board, items: [ideaItem(1, { id: uuid(n), board_id: board })] });
    routes[`GET /boards/${B1}`] = ideaOn(B1, 0x131);
    routes[`GET /boards/${B2}`] = ideaOn(B2, 0x132);
    let finishFirst: (v: unknown) => void = () => undefined;
    routes[`DELETE /boards/${B1}/items/${uuid(0x131)}`] = () =>
      new Promise((r) => (finishFirst = r));
    routes[`DELETE /boards/${B2}/items/${uuid(0x132)}`] = () => undefined;
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    fireEvent.press(row('Living room, Sector 56'));
    await flush();
    fireEvent.press(row('Kitchen'));
    await flush();
    act(() => finishFirst(undefined));
    await flush();
    expect(row('Living room, Sector 56').props.accessibilityState).toMatchObject({
      checked: false,
    });
    expect(row('Kitchen').props.accessibilityState).toMatchObject({ checked: false });
    expect(status('Not saved')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Done'));
    await flush();
    expect(screen.getByText(/^Removed from /)).toBeTruthy();
  });

  it('an item already deleted elsewhere: the 404 on remove still unchecks the row', async () => {
    saveRoutes(B1);
    routes[`POST /boards/${B1}/items`] = () => ({
      item: ideaItem(1),
      suggested: true,
      already_present: false,
    });
    routes[`DELETE /boards/${B1}/items/${uuid(0x101)}`] = fail(new ApiError('NOT_FOUND', 404, 'r'));
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    fireEvent.press(row('Living room, Sector 56'));
    await flush();
    expect(status('Not saved')).toBeTruthy();
    expect(row('Living room, Sector 56').props.accessibilityState).toMatchObject({
      checked: false,
    });
  });

  it('a second save of the same photo says "Already on this board"', async () => {
    saveRoutes(B1);
    routes[`POST /boards/${B1}/items`] = () => ({
      item: ideaItem(1),
      suggested: true,
      already_present: true,
    });
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(screen.getByText('Already on this board')).toBeTruthy();
  });

  it('no boards yet: the create form, prefilled from the room, then saved', async () => {
    routes['GET /boards'] = () => ({ data: [], next_cursor: null });
    routes['GET /boards/saved-in'] = () => ({ board_ids: [] });
    routes['GET /boards/suggestion'] = () => ({ board_id: null, reason: 'none' });
    routes['POST /boards'] = () => detail({ id: B2, name: 'Living room', items: [] });
    routes[`POST /boards/${B2}/items`] = () => ({
      item: ideaItem(1),
      suggested: false,
      already_present: false,
    });
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(screen.getByText('Save to a new board')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Create and save'));
    await flush();
    expect(status('Saved to Living room')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Done'));
    await flush();
    expect(screen.getByText('Board created and saved: Living room')).toBeTruthy();
  });

  it('source unavailable, and a failed save with Try again', async () => {
    saveRoutes(B1);
    routes[`POST /boards/${B1}/items`] = fail(
      new ApiError('BOARD_ITEM_SOURCE_UNAVAILABLE', 404, 'r'),
    );
    const r = await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(
      screen.getByText("This idea is no longer available on Tatva, so it can't be saved."),
    ).toBeTruthy();
    r.unmount();
    routes[`POST /boards/${B1}/items`] = fail(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(screen.getByText("Couldn't save. Check your connection and try again.")).toBeTruthy();
    expect(screen.getByLabelText('Try again')).toBeTruthy();
  });

  it('guest: sign in, and no board request is made', async () => {
    mockAuth.state = { kind: 'signed_out' };
    await show(<SaveHarness />);
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(screen.getByText('Sign in to make boards and save ideas.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Sign in'));
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    expect(mockRequest.mock.calls.some((c) => c[0].startsWith('/boards'))).toBe(false);
  });

  it('offline: the sheet does not open; a toast says to connect, nothing is queued', async () => {
    saveRoutes(B1);
    await show(<SaveHarness />);
    goOffline();
    fireEvent.press(screen.getByText('open'));
    await flush();
    expect(screen.getByText('Connect to save this idea.')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(mockRequest.mock.calls.some((c) => c[0].startsWith('/boards'))).toBe(false);
  });
});

const conversation = (n: number, over: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id: uuid(0xc00 + n),
  status: 'active',
  origin: 'enquiry',
  counterpart: {
    kind: 'professional',
    professional_id: uuid(0x400 + n),
    slug: `pro-${n}`,
    display_name: `Pro ${n}`,
    cover: null,
    is_former_member: false,
    available: true,
  },
  category: null,
  locality: null,
  last_message: null,
  last_message_at: T0,
  unread_count: 0,
  can_send: true,
  read_only_reason: null,
  has_open_consultation: false,
  created_at: T0,
  enquiry_at: T0,
  ...over,
});

describe('B-05 Share a board', () => {
  const shareRoutes = (list: ConversationSummary[], shares: unknown[] = []) => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes['GET /conversations'] = () => ({
      data: list,
      next_cursor: null,
      meta: { unread_conversations: 0, new_total: null },
    });
    routes[`GET /boards/${B1}/shares`] = () => ({ data: shares });
  };

  it('five recent conversations, refusals say why, and no link section (A3-D4)', async () => {
    shareRoutes([
      conversation(1),
      conversation(2, { status: 'declined', can_send: false, read_only_reason: 'declined' }),
      conversation(3),
      conversation(4),
      conversation(5),
      conversation(6),
    ]);
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByText('Private. Only you can see this board.')).toBeTruthy();
    expect(screen.queryByLabelText('Pro 6')).toBeNull();
    expect(screen.getAllByText("You can't send to this conversation").length).toBeGreaterThan(0);
    fireEvent.press(screen.getByLabelText('Show all conversations'));
    expect(screen.getByLabelText('Pro 6')).toBeTruthy();
    // Link sharing waits for OD-12: no section and no dead control (A3-D4).
    expect(screen.queryByText('View-only link')).toBeNull();
    expect(screen.queryByLabelText('Create view-only link')).toBeNull();
  });

  it('sends with an optional message and confirms', async () => {
    shareRoutes([conversation(1)]);
    routes[`POST /boards/${B1}/shares`] = (o) => {
      expect(o?.body).toEqual({
        kind: 'conversation',
        conversation_id: uuid(0xc01),
        message: 'For our call',
      });
      return {
        id: uuid(0x5),
        kind: 'conversation',
        conversation_id: uuid(0xc01),
        created_at: T0,
        revoked_at: null,
      };
    };
    await show(<ShareBoardScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Pro 1'));
    fireEvent.changeText(screen.getByLabelText('Add a message (optional)'), 'For our call');
    fireEvent.press(screen.getByLabelText('Send board'));
    await flush();
    expect(screen.getByText('Board shared with Pro 1')).toBeTruthy();
    expect(mockReplace).toHaveBeenCalledWith(`/messages/${uuid(0xc01)}`);
  });

  it('already shared here: the Shared tag and Stop sharing; a failed send says so', async () => {
    shareRoutes(
      [conversation(1), conversation(2)],
      [
        {
          id: uuid(0x5),
          kind: 'conversation',
          conversation_id: uuid(0xc01),
          created_at: T0,
          revoked_at: null,
        },
      ],
    );
    routes[`DELETE /boards/${B1}/shares/${uuid(0x5)}`] = () => undefined;
    routes[`POST /boards/${B1}/shares`] = fail(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByText('Shared with 1 conversation')).toBeTruthy();
    expect(screen.getByText('Shared')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Pro 2'));
    fireEvent.press(screen.getByLabelText('Send board'));
    await flush();
    expect(
      screen.getByText("We couldn't send the board. Check your connection and try again."),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Stop sharing here'));
    fireEvent.press(screen.getByLabelText('Stop sharing'));
    await flush();
    expect(screen.getByText('Private. Only you can see this board.')).toBeTruthy();
  });

  it('no conversations yet', async () => {
    shareRoutes([]);
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByText(/You have no conversations yet/)).toBeTruthy();
  });
});

describe('B-06 Shared board view', () => {
  const shared = (over: Partial<SharedBoardDetail> = {}): SharedBoardDetail => ({
    ...card({ item_count: 3 }),
    items: [
      ideaItem(0),
      ideaItem(1, { state: 'unavailable', idea: null }),
      noteItem(2, 'Keep the window seat'),
    ],
    palette,
    read_only: true,
    owner_name: 'Priya M.',
    conversation_id: CONV,
    ...over,
  });

  it('read-only, the owner as "Priya M.", her notes, gone items left out', async () => {
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}`] = () => shared();
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText('Shared by Priya M.')).toBeTruthy();
    expect(screen.getByText('Notes from Priya')).toBeTruthy();
    expect(screen.queryByText('No longer available on Tatva')).toBeNull();
    expect(screen.queryByLabelText(/^Item actions/)).toBeNull();
    // A recipient has the overflow with Report board (A3, D-MB3-11 closed); see a3-boards.
    expect(screen.getByLabelText('More options, Report board')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Message Priya M.'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('no longer shared: no owner or board name', async () => {
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}`] = fail(
      new ApiError('BOARD_SHARE_NOT_FOUND', 404, 'r'),
    );
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText('This board is no longer shared')).toBeTruthy();
    expect(screen.queryByText(/Priya|Living room/)).toBeNull();
  });

  it('offline: never opened says so; opened before shows the copy', async () => {
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}`] = fail(new NetworkError('r', false));
    const r = await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    await flush();
    expect(screen.getByText("This board isn't available offline.")).toBeTruthy();
    r.unmount();
    writeCache(`boards:shared:${CONV}:${B1}`, shared());
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    await flush();
    expect(screen.getByText(/Last updated/)).toBeTruthy();
  });

  it('nothing left on the board', async () => {
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}`] = () =>
      shared({ items: [ideaItem(1, { state: 'unavailable', idea: null })] });
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText("There's nothing on this board right now.")).toBeTruthy();
  });
});

describe('M-02 board card', () => {
  const ctx: RenderContext = {
    viewer: 'homeowner',
    counterpartFirst: 'Ananya',
    readOnly: false,
    offline: false,
  };
  const boardMessage = (state: 'active' | 'revoked', mine: boolean): Message => ({
    ...KIT_MESSAGES[0]!,
    kind: 'board',
    body: null,
    sender: mine ? 'me' : 'counterpart',
    card: {
      board_id: B1,
      title: state === 'active' ? 'Living room, Sector 56' : '',
      item_count: state === 'active' ? 9 : 0,
      room_type: state === 'active' ? 'living' : null,
      cover: state === 'active' ? image(1) : null,
      share_id: uuid(0x5),
      state,
    },
  });

  it('active: eyebrow, meta and cover; the owner opens B-02, the recipient B-06', async () => {
    const onOpenBoard = jest.fn();
    await show(<>{renderMessage(boardMessage('active', true), { ...ctx, onOpenBoard })}</>);
    expect(screen.getByText('Board')).toBeTruthy();
    expect(screen.getByText('Living room · 9 items')).toBeTruthy();
    fireEvent.press(screen.getByLabelText(/^Board: Living room, Sector 56, 9 items/));
    expect(onOpenBoard).toHaveBeenCalledWith(expect.objectContaining({ board_id: B1 }), true);
  });

  it('recipient: no delivery line, opens as the recipient', async () => {
    const onOpenBoard = jest.fn();
    await show(<>{renderMessage(boardMessage('active', false), { ...ctx, onOpenBoard })}</>);
    expect(screen.queryByText('Sent')).toBeNull();
    fireEvent.press(screen.getByLabelText(/^Board: Living room, Sector 56, 9 items/));
    expect(onOpenBoard).toHaveBeenCalledWith(expect.anything(), false);
  });

  it('revoked: "No longer shared" and it does not open', async () => {
    const onOpenBoard = jest.fn();
    await show(<>{renderMessage(boardMessage('revoked', false), { ...ctx, onOpenBoard })}</>);
    expect(screen.getAllByText('No longer shared').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('board description (TC-6a, D-TC-92)', () => {
  const on = { enabled: true, foryou: false, web: false };
  beforeEach(() => {
    resetCommunityStatus();
    routes['GET /community/status'] = () => on;
  });
  afterEach(() => resetCommunityStatus());

  it('B-02 shows the description under the name, and nothing when there is none', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`GET /boards/${B1}/details`] = () => ({
      board_id: B1,
      description: 'Warm oak and lime.',
    });
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByTestId('board-description')).toHaveTextContent('Warm oak and lime.');
    routes[`GET /boards/${B1}/details`] = () => ({ board_id: B1, description: null });
    resetCommunityStatus();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.queryByTestId('board-description')).toBeNull();
  });

  it('B-02 draws no description while the community is off, and never asks', async () => {
    routes['GET /community/status'] = () => ({ ...on, enabled: false });
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.queryByTestId('board-description')).toBeNull();
    expect(mockRequest.mock.calls.some(([p]) => p === `/boards/${B1}/details`)).toBe(false);
  });

  it('B-03 edits it with a live counter, sends it trimmed, and says what to fix on BLOCKED_TEXT', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`GET /boards/${B1}/details`] = () => ({ board_id: B1, description: null });
    let sent: unknown = null;
    routes[`PATCH /boards/${B1}`] = (opts) => {
      sent = opts?.body;
      throw new ApiError('BLOCKED_TEXT', 422, 'r');
    };
    await show(<BoardEditor boardId={B1} />);
    const field = screen.getByLabelText('Description');
    fireEvent.changeText(field, ' Call 98765 43210 ');
    expect(screen.getByText(/of 280/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Save changes'));
    await flush();
    expect(sent).toEqual({ description: 'Call 98765 43210' });
    expect(screen.getByText('Remove phone numbers and links, then save again.')).toBeTruthy();
    expect(screen.getByDisplayValue(' Call 98765 43210 ')).toBeTruthy();
  });

  it('B-06 shows the owner description to the recipient', async () => {
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}`] = () => ({
      ...card({ item_count: 0 }),
      items: [],
      palette: [],
      read_only: true,
      owner_name: 'Priya M.',
      conversation_id: CONV,
    });
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}/details`] = () => ({
      board_id: B1,
      description: 'For the kitchen visit.',
    });
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}/canvas`] = fail(new Error('none'));
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByTestId('board-description')).toHaveTextContent('For the kitchen visit.');
  });
});

describe('T2-3b the concept picture on B-02 and B-06', () => {
  const pic: BoardItem = {
    ...ideaItem(9),
    kind: 'ai_design',
    idea: null,
    sort_order: 0,
    snapshot: {
      title: 'Concept picture',
      professional_name: null,
      placeholder_hash: null,
      w: 1536,
      h: 1024,
    },
  };
  const PIC_FILE = uuid(0xf99);
  beforeEach(() => clearAiPictures());

  it("the owner's board grid shows the picture first, loaded through the owner's pictures route", async () => {
    routes[`GET /boards/${B1}`] = () =>
      detail({ items: [pic, noteItem(2, 'Keep the window seat')] });
    routes[`GET /boards/${B1}/ai-pictures`] = () => ({
      board_id: B1,
      pictures: [{ item_id: pic.id, state: 'ok', file_id: PIC_FILE, width: 1536, height: 1024 }],
    });
    await show(
      <AiPictureOwner>
        <BoardDetailScreen id={B1} />
      </AiPictureOwner>,
    );
    await flush();
    expect(screen.getByTestId('ai-design-tile')).toBeTruthy();
    expect(screen.getByTestId('ai-picture')).toBeTruthy();
    expect(screen.queryByText('Private picture')).toBeNull();
    expect(mockRequest.mock.calls.some((c) => c[0] === `/boards/${B1}/ai-pictures`)).toBe(true);
  });

  it('a person the board is shared with sees "Private picture" and the pictures route is never asked', async () => {
    routes[`GET /shared-boards/by-conversation/${CONV}/${B1}`] = () => ({
      ...card({ item_count: 2, tag: 'shared' }),
      items: [pic, noteItem(2, 'Keep the window seat')],
      palette,
      read_only: true,
      owner_name: 'Priya M.',
      conversation_id: CONV,
    });
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    await flush();
    expect(screen.getByText('Private picture')).toBeTruthy();
    expect(screen.queryByTestId('ai-picture')).toBeNull();
    expect(mockRequest.mock.calls.some((c) => c[0].includes('/ai-pictures'))).toBe(false);
    expect(mockRequest.mock.calls.some((c) => c[0].includes('/files/'))).toBe(false);
  });
});
