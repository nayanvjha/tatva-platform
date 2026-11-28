import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import type {
  BoardCanvasView,
  BoardCard,
  BoardDetail,
  BoardItem,
  BoardLimits,
  ConversationSummary,
  Me,
  Message,
  SharedBoardDetail,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import { useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BoardDetailScreen } from '@/components/boards/BoardDetailScreen';
import { BoardEditor } from '@/components/boards/BoardEditor';
import { takeCanvasSegment } from '@/components/boards/CanvasSegments';
import { MyBoards } from '@/components/boards/MyBoards';
import { ShareBoardScreen } from '@/components/boards/ShareBoardScreen';
import { SharedBoardScreen } from '@/components/boards/SharedBoardScreen';
import { takeComposerFocus } from '@/components/messaging/Composer';
import { KIT_MESSAGES } from '@/components/messaging/MessagingKit';
import { renderMessage, type RenderContext } from '@/components/messaging/MessageRenderer';
import { ToastProvider } from '@/components/Overlays';
import type * as ApiModule from '@/lib/api';
import { signInFlow } from '@/lib/sign-in-flow';
import {
  boardCacheKey,
  noteSharedWith,
  resetAppFlags,
  takeSharedWith,
  BOARD_LIST_CACHE,
} from './boards';
import { writeCache } from './offline-cache';

/**
 * A3 (Part 10) frame tests: one test per tatva-boards frame the 10.0 audit found open
 * (`phases/.a3-frame-audit.txt`), named after the frame. The MB-3 suite stays in
 * boards-screens.test.tsx; this file uses the same doubles.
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
const mockAuth = {
  state: { kind: 'signed_in', me: ME } as AuthState,
  setMe: jest.fn(),
  forget: jest.fn(() => Promise.resolve()),
};
jest.mock('@/lib/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('@/lib/sign-in-flow', () => ({
  homeFor: () => '/',
  useSignInFlow: () => ({ browsing: true }),
  signInFlow: { startGated: jest.fn(), set: jest.fn() },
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
const LIMITS = (over: Partial<BoardLimits> = {}): BoardLimits => ({
  boards: { used: 2, limit: 50 },
  items_per_board: 300,
  notes_per_board: 100,
  note_length: 500,
  ...over,
});
const expired = () => new ApiError('SESSION_EXPIRED', 401, 'r');
const dims = jest.mocked(useWindowDimensions);
// eslint-disable-next-line @typescript-eslint/unbound-method -- a jest.fn double, never bound
const startGated = jest.mocked(signInFlow.startGated);

beforeEach(() => {
  startGated.mockClear();
  mockAuth.forget.mockClear();
  dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  takeCanvasSegment();
});

const twoBoards = () => ({
  data: [card({ item_count: 2 }), card({ id: B2, name: 'Kitchen', room_type: 'kitchen' })],
  next_cursor: null,
});

// ---------------------------------------------------------------------------------------------
// 10.2: B-01 My boards

describe('A3 B-01 My boards (phase 10.2)', () => {
  it('B-01 / 200% text, one column', async () => {
    routes['GET /boards'] = twoBoards;
    const r = await show(<MyBoards />);
    expect(screen.getAllByTestId('board-cell')[0]).toHaveStyle({ width: '48%' });
    r.unmount();
    dims.mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 2 });
    await show(<MyBoards />);
    for (const cell of screen.getAllByTestId('board-cell')) {
      expect(cell).toHaveStyle({ width: '100%' });
    }
  });

  it('B-01 / Board deleted', async () => {
    let lists = 0;
    routes['GET /boards'] = () => {
      lists += 1;
      return lists === 1 ? twoBoards() : { data: [card({ id: B2, name: 'Kitchen' })] };
    };
    routes[`DELETE /boards/${B1}`] = () => undefined;
    await show(<MyBoards />);
    expect(screen.getByText('2 boards')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('More actions, Living room, Sector 56'));
    fireEvent.press(screen.getByText('Delete board'));
    // A private board: the dialog does not mention people it was shared with (B-03 frame).
    expect(screen.queryByText(/People you shared it with/)).toBeNull();
    fireEvent.press(screen.getByLabelText('Delete board'));
    await flush();
    expect(screen.getByText('Board deleted')).toBeTruthy();
    expect(screen.getByText('1 board')).toBeTruthy();
  });

  it('B-01 / Default, professional', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, roles: ['professional'], active_role: 'professional' },
    };
    routes['GET /boards'] = twoBoards;
    await show(<MyBoards />);
    expect(screen.getByText('2 boards')).toBeTruthy();
    expect(screen.getByLabelText('Kitchen, 0 items, Private')).toBeTruthy();
    expect(screen.getByLabelText('Create a board')).toBeTruthy();
  });

  it('B-01 / Refresh failed, cached', async () => {
    let lists = 0;
    routes['GET /boards'] = () => {
      lists += 1;
      if (lists > 1) throw new ApiError('UNEXPECTED_RESPONSE', 500, 'r');
      return twoBoards();
    };
    routes[`DELETE /boards/${B2}`] = () => undefined;
    await show(<MyBoards />);
    fireEvent.press(screen.getByLabelText('More actions, Kitchen'));
    fireEvent.press(screen.getByText('Delete board'));
    fireEvent.press(screen.getByLabelText('Delete board'));
    await flush();
    expect(
      screen.getByText("We couldn't refresh your boards. Showing what we last loaded."),
    ).toBeTruthy();
    expect(screen.getByText('2 boards')).toBeTruthy();
  });

  it('B-01 / Cover failed', async () => {
    routes['GET /boards'] = () => ({
      data: [
        card({ item_count: 2, cover: image(1), cover_kind: 'first_image' }),
        card({ id: B2, name: 'Kitchen', item_count: 1, cover: image(2) }),
      ],
      next_cursor: null,
    });
    await show(<MyBoards />);
    expect(screen.getAllByTestId('board-cover-image')).toHaveLength(2);
    expect(screen.queryByTestId('board-typographic-cover')).toBeNull();
    fireEvent(screen.getAllByTestId('board-cover-image')[0]!, 'error');
    expect(screen.getAllByTestId('board-cover-image')).toHaveLength(1);
    expect(screen.getAllByTestId('board-typographic-cover')).toHaveLength(1);
  });

  it('B-01 / Guest signed in, returns', async () => {
    mockAuth.state = { kind: 'signed_out' };
    await show(<MyBoards />);
    fireEvent.press(screen.getByLabelText('Sign in'));
    expect(startGated).toHaveBeenCalledWith(
      'Sign in to make boards. You will come back to Boards.',
      '/canvas',
    );
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    // The Canvas tab opens on Boards next, not on Ideas.
    expect(takeCanvasSegment()).toBe('boards');
  });

  it('B-01 / Long name, many boards: every page is loaded (D-A3-21)', async () => {
    routes['GET /boards?limit=50'] = () => ({ data: [card()], next_cursor: 'c2' });
    routes['GET /boards?limit=50&cursor=c2'] = () => ({
      data: [card({ id: B2, name: 'A very long board name for the guest bedroom upstairs' })],
      next_cursor: null,
    });
    await show(<MyBoards />);
    expect(screen.getByText('2 boards')).toBeTruthy();
    expect(screen.getByLabelText(/^A very long board name/)).toBeTruthy();
  });

  it('B-01 / Long-press action sheet', async () => {
    routes['GET /boards'] = twoBoards;
    await show(<MyBoards />);
    fireEvent(screen.getByLabelText('Kitchen, 0 items, Private'), 'longPress');
    expect(screen.getByText('Rename and edit')).toBeTruthy();
    expect(screen.getByText('Share')).toBeTruthy();
    fireEvent.press(screen.getByText('Rename and edit'));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${B2}/edit`);
  });

  it('B-01 / Suspended, read-only', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...ME, status: 'suspended' } };
    routes['GET /boards'] = twoBoards;
    await show(<MyBoards />);
    expect(
      screen.getByText('Your account is suspended, so your boards are read-only.'),
    ).toBeTruthy();
    expect(screen.queryByText('Your account is on hold')).toBeNull();
    fireEvent.press(screen.getByLabelText('See why'));
    expect(mockPush).toHaveBeenCalledWith('/suspended');
    // Long press opens nothing while read-only.
    fireEvent(screen.getByLabelText('Kitchen, 0 items, Private'), 'longPress');
    expect(screen.queryByText('Rename and edit')).toBeNull();
  });

  it('B-01 board limit from GET /boards/limits, before a refusal (T-C08)', async () => {
    routes['GET /boards'] = twoBoards;
    routes['GET /boards/limits'] = () => LIMITS({ boards: { used: 2, limit: 2 } });
    const r = await show(<MyBoards />);
    expect(screen.getByLabelText('Create a board')).toBeDisabled();
    expect(
      screen.getByText('You have 2 boards, the most for now. Delete one to make a new board.'),
    ).toBeTruthy();
    r.unmount();
    // The read failing (an older API) keeps Create on: B-03's refusal is the fallback.
    routes['GET /boards/limits'] = fail(new ApiError('NOT_FOUND', 404, 'r'));
    await show(<MyBoards />);
    expect(screen.getByLabelText('Create a board')).toBeEnabled();
  });
});

// ---------------------------------------------------------------------------------------------
// 10.2: B-02 Board detail

const openBarMenu = () => fireEvent.press(screen.getByLabelText('More actions'));

describe('A3 B-02 Board detail (phase 10.2)', () => {
  it('B-02 / Add note, keyboard open', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    openBarMenu();
    fireEvent.press(screen.getByText('Add note'));
    expect(screen.getByText('Add note')).toBeTruthy();
    expect(screen.getByText('Only you can see notes unless you share the board.')).toBeTruthy();
    expect(screen.queryByText(/\/ 500/)).toBeNull();
    fireEvent.changeText(screen.getByLabelText('Note'), 'a'.repeat(400));
    expect(screen.getByText('400 / 500')).toBeTruthy();
  });

  it('B-02 / Board deleted elsewhere', async () => {
    routes[`GET /boards/${B1}`] = fail(new ApiError('BOARD_NOT_FOUND', 404, 'r'));
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('This board was deleted')).toBeTruthy();
    expect(screen.getByText('It was deleted on another device.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to boards'));
    expect(mockReplace).toHaveBeenCalledWith('/boards');
  });

  it('B-02 / Board full', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes['GET /boards/limits'] = () => LIMITS({ items_per_board: 3 });
    await show(<BoardDetailScreen id={B1} />);
    openBarMenu();
    expect(screen.getAllByText('This board is full.').length).toBeGreaterThan(0);
    fireEvent.press(screen.getByText('Add note'));
    expect(screen.queryByText('Only you can see notes unless you share the board.')).toBeNull();
  });

  it('B-02 / Board overflow', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    openBarMenu();
    for (const row of ['Edit board', 'Add note', 'Add a colour', 'Delete board']) {
      expect(screen.getByText(row)).toBeTruthy();
    }
    expect(screen.queryByText('Add a note')).toBeNull();
    expect(screen.queryByText('This board is full.')).toBeNull();
  });

  it('B-02 / Cover updated', async () => {
    const patches: unknown[] = [];
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`PATCH /boards/${B1}`] = (o) => {
      patches.push(o?.body);
      return detail();
    };
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    fireEvent.press(screen.getByText('Set as cover'));
    await flush();
    expect(patches).toEqual([{ cover_item_id: uuid(0x100) }]);
    expect(screen.getByText('Cover updated')).toBeTruthy();
  });

  it('B-02 / Filter emptied by a remove', async () => {
    let removed = false;
    routes[`GET /boards/${B1}`] = () =>
      removed ? detail({ item_count: 2, items: [ideaItem(0), ideaItem(1)] }) : detail();
    routes[`DELETE /boards/${B1}/items/${uuid(0x102)}`] = () => {
      removed = true;
      return undefined;
    };
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Notes 1'));
    expect(screen.getByLabelText('Notes 1')).toBeSelected();
    fireEvent.press(screen.getByLabelText(/^Item actions/));
    fireEvent.press(screen.getByText('Remove from board'));
    await flush();
    expect(screen.queryByLabelText('Notes 1')).toBeNull();
    expect(screen.getByLabelText('All 2')).toBeSelected();
  });

  it('B-02 / Note added', async () => {
    const posts: unknown[] = [];
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`POST /boards/${B1}/items`] = (o) => {
      posts.push(o?.body);
      return { item: noteItem(3, 'Teak swing'), already_present: false };
    };
    await show(<BoardDetailScreen id={B1} />);
    openBarMenu();
    fireEvent.press(screen.getByText('Add note'));
    fireEvent.changeText(screen.getByLabelText('Note'), 'Teak swing');
    fireEvent.press(screen.getByLabelText('Save'));
    await flush();
    expect(posts).toEqual([{ kind: 'note', note_text: 'Teak swing' }]);
    expect(screen.getByText('Note added')).toBeTruthy();
  });

  it('B-02 / Empty board', async () => {
    routes[`GET /boards/${B1}`] = () => detail({ item_count: 0, items: [], palette: [] });
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByLabelText(/^Share board/)).toBeDisabled();
    expect(screen.getByText('Add something to the board before sharing it.')).toBeTruthy();
    expect(screen.getByText('Save ideas to it, or add a note or a colour.')).toBeTruthy();
    expect(screen.queryByText(/products or Tatva AI designs/)).toBeNull();
  });

  it('B-02 / Loading', async () => {
    writeCache(BOARD_LIST_CACHE, { data: [card({ item_count: 9 })], next_cursor: null });
    routes[`GET /boards/${B1}`] = () => new Promise(() => undefined);
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByTestId('board-loading')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Living room, Sector 56' })).toBeTruthy();
    expect(screen.getByText('Living room · 9 items · Private')).toBeTruthy();
    expect(screen.getByTestId('palette-strip')).toBeTruthy();
    expect(screen.getByTestId('board-chip-skeletons').children).toHaveLength(4);
  });

  it('B-02 / Moved', async () => {
    const patches: { path: string; body: unknown }[] = [];
    routes[`GET /boards/${B1}`] = () => detail();
    routes['GET /boards'] = twoBoards;
    for (const b of [B1, B2]) {
      routes[`PATCH /boards/${b}/items/${uuid(0x100)}`] = (o) => {
        patches.push({ path: b, body: o?.body });
        return ideaItem(0);
      };
    }
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    fireEvent.press(screen.getByText('Move to another board'));
    await flush();
    fireEvent.press(screen.getByLabelText(/Kitchen, 0 items/));
    await flush();
    expect(screen.getByText('Moved to Kitchen')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Undo'));
    await flush();
    expect(patches).toEqual([
      { path: B1, body: { move_to_board_id: B2 } },
      { path: B2, body: { move_to_board_id: B1, sort_order: 0 } },
    ]);
  });

  it('B-02 / Offline', async () => {
    writeCache(boardCacheKey(B1), detail());
    routes[`GET /boards/${B1}`] = fail(new NetworkError('r', false));
    await show(<BoardDetailScreen id={B1} />);
    goOffline();
    await flush();
    const share = screen.getByLabelText("Share board. You're offline");
    expect(share).toBeDisabled();
    expect(screen.queryByLabelText('More actions')).toBeNull();
  });

  it('B-02 / Palette info sheet', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getAllByTestId('palette-strip')).toHaveLength(1);
    fireEvent.press(screen.getByLabelText('About these colours'));
    expect(screen.getAllByText('Colours on this board').length).toBeGreaterThan(1);
    expect(screen.getAllByTestId('palette-strip')).toHaveLength(2);
  });

  it('B-02 / Returned from sharing', async () => {
    routes[`GET /boards/${B1}`] = () =>
      detail({ shares: { conversation_count: 1, link_active: false } });
    noteSharedWith(B1, 'Ananya Sethi');
    const r = await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('Shared with Ananya Sethi in Messages.')).toBeTruthy();
    expect(screen.getByText('Living room · 3 items · Shared')).toBeTruthy();
    r.unmount();
    // One visit only.
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.queryByText('Shared with Ananya Sethi in Messages.')).toBeNull();
  });

  it('B-02 / Suspended, read-only', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...ME, status: 'suspended' } };
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByText('Your account is suspended, so this board is read-only.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('See why'));
    expect(mockPush).toHaveBeenCalledWith('/suspended');
    expect(screen.queryByLabelText(/^Share board/)).toBeNull();
  });

  it('B-02 / Tile overflow', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    expect(screen.getByRole('header', { name: 'Warm living' })).toBeTruthy();
    for (const row of ['Open source', 'Set as cover', 'Move to another board']) {
      expect(screen.getByText(row)).toBeTruthy();
    }
    expect(screen.getByText('Remove from board')).toBeTruthy();
  });

  it('B-02 / Unavailable items', async () => {
    routes[`GET /boards/${B1}`] = () =>
      detail({ item_count: 2, items: [ideaItem(0, { state: 'unavailable' }), ideaItem(1)] });
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    expect(screen.getByText('Remove from board')).toBeTruthy();
    for (const row of ['Open source', 'Set as cover', 'Move to another board', 'Move down']) {
      expect(screen.queryByText(row)).toBeNull();
    }
  });

  it('B-02 / Signed out, return (T-G01)', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`DELETE /boards/${B1}/items/${uuid(0x100)}`] = fail(expired());
    await show(<BoardDetailScreen id={B1} />);
    fireEvent.press(screen.getAllByLabelText(/^Item actions/)[0]!);
    fireEvent.press(screen.getByText('Remove from board'));
    await flush();
    expect(startGated).toHaveBeenCalledWith(
      'You were signed out. Sign in again to go back to Living room, Sector 56.',
      `/boards/${B1}`,
    );
    expect(mockAuth.forget).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
  });
});

// ---------------------------------------------------------------------------------------------
// 10.2: B-03 Create or edit board

const editDetail = (over: Partial<BoardDetail> = {}) => detail(over);

describe('A3 B-03 Create or edit board (phase 10.2)', () => {
  it('B-03 / 200% text: room chips wrap', async () => {
    await show(<BoardEditor />);
    expect(screen.getByLabelText('Rooms')).toHaveStyle({ flexWrap: 'wrap' });
  });

  it('B-03 / Create, keyboard open', async () => {
    await show(<BoardEditor />);
    const field = screen.getByLabelText('Board name');
    expect(field.props.autoFocus).toBe(true);
    expect(field.props.returnKeyType).toBe('done');
  });

  it('B-03 / Creating', async () => {
    routes['POST /boards'] = () => new Promise(() => undefined);
    await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Dining room');
    fireEvent.press(screen.getByLabelText('Create board'));
    await flush();
    expect(screen.getByText('Creating')).toBeTruthy();
    expect(screen.getByLabelText('Board name').props.editable).toBe(false);
    expect(screen.getByLabelText('Kitchen')).toBeDisabled();
  });

  it('B-03 / Saving changes', async () => {
    const patches: unknown[] = [];
    routes[`GET /boards/${B1}`] = () => editDetail();
    routes[`PATCH /boards/${B1}`] = (o) => {
      patches.push(o?.body);
      return editDetail({ name: 'Living room' });
    };
    await show(<BoardEditor boardId={B1} />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Living room');
    fireEvent.press(screen.getByLabelText('Save changes'));
    await flush();
    expect(patches).toEqual([{ name: 'Living room' }]);
    expect(screen.getByText('Changes saved')).toBeTruthy();
    expect(mockBack).toHaveBeenCalled();
  });

  it('B-03 / Delete, private board', async () => {
    routes[`GET /boards/${B1}`] = () => editDetail();
    const r = await show(<BoardEditor boardId={B1} />);
    fireEvent.press(screen.getByLabelText('Delete board'));
    expect(screen.getByText(/Ideas stay where they came from\.$/)).toBeTruthy();
    expect(screen.queryByText(/People you shared it with/)).toBeNull();
    r.unmount();
    routes[`GET /boards/${B1}`] = () =>
      editDetail({ shares: { conversation_count: 1, link_active: false } });
    await show(<BoardEditor boardId={B1} />);
    fireEvent.press(screen.getByLabelText('Delete board'));
    expect(screen.getByText(/People you shared it with will see/)).toBeTruthy();
  });

  it('B-03 / Discard changes', async () => {
    routes[`GET /boards/${B1}`] = () => editDetail();
    await show(<BoardEditor boardId={B1} />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Living room');
    act(() => mockBeforeRemove?.({ preventDefault: jest.fn(), data: { action: {} } }));
    expect(screen.getByText('Discard changes?')).toBeTruthy();
    expect(screen.queryByText('Your changes to this board will be lost.')).toBeNull();
    expect(screen.getByLabelText('Keep editing')).toBeTruthy();
  });

  it('B-03 / Edit, private', async () => {
    routes[`GET /boards/${B1}`] = () => editDetail();
    await show(<BoardEditor boardId={B1} />);
    expect(screen.getByText('Private')).toBeTruthy();
    const del = screen.getByLabelText('Delete board');
    expect(del).toBeTruthy();
    expect(screen.queryByLabelText('Manage sharing')).toBeNull();
  });

  it('B-03 / Edit, shared', async () => {
    routes[`GET /boards/${B1}`] = () =>
      editDetail({ shares: { conversation_count: 2, link_active: false } });
    await show(<BoardEditor boardId={B1} />);
    expect(screen.getByText('Shared in 2 conversations')).toBeTruthy();
    expect(screen.getByText('People you shared it with can view it, not change it.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Manage sharing'));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${B1}/share`);
  });

  it('B-03 / Offline', async () => {
    await show(<BoardEditor />);
    goOffline();
    await flush();
    expect(screen.getByText("You're offline")).toBeTruthy();
    expect(screen.getByText('Your typing is kept.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Dining room');
    expect(screen.getByLabelText('Create board')).toBeDisabled();
    expect(screen.getByLabelText('Board name').props.value).toBe('Dining room');
  });

  it('B-03 / Signed out, entries kept (T-G01)', async () => {
    routes['POST /boards'] = fail(expired());
    const r = await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Dining room');
    fireEvent.press(screen.getByLabelText('Dining'));
    fireEvent.press(screen.getByLabelText('Create board'));
    await flush();
    expect(startGated).toHaveBeenCalledWith(
      'You were signed out. Sign in again and your board name will still be there.',
      '/canvas',
    );
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
    expect(takeCanvasSegment()).toBe('boards');
    r.unmount();
    // The next open of the form, after sign-in, has the name and the room back.
    await show(<BoardEditor />);
    expect(screen.getByLabelText('Board name').props.value).toBe('Dining room');
    expect(screen.getByLabelText('Dining')).toBeSelected();
  });
});

// ---------------------------------------------------------------------------------------------
// 10.3: B-05 Share a board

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
  category: { id: uuid(0x900), slug: 'interior-designer', name: 'Interior Designer' },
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
const liveShare = (n: number) => ({
  id: uuid(0x500 + n),
  kind: 'conversation',
  conversation_id: uuid(0xc00 + n),
  created_at: T0,
  revoked_at: null,
});
const shareRoutes = (list: ConversationSummary[], shares: unknown[] = []) => {
  routes[`GET /boards/${B1}`] = () => detail();
  routes['GET /conversations'] = () => ({
    data: list,
    next_cursor: null,
    meta: { unread_conversations: 0, new_total: null },
  });
  routes[`GET /boards/${B1}/shares`] = () => ({ data: shares });
};
const sevenConversations = () => [1, 2, 3, 4, 5, 6, 7].map((n) => conversation(n));

describe('A3 B-05 Share a board (phase 10.3)', () => {
  it('B-05 / All conversations, search', async () => {
    shareRoutes(sevenConversations());
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.queryByLabelText('Pro 6')).toBeNull();
    expect(screen.queryByLabelText('Search conversations')).toBeNull();
    fireEvent.press(screen.getByLabelText('Show all conversations'));
    expect(screen.getByText('Choose a conversation')).toBeTruthy();
    expect(screen.getByText('7 conversations')).toBeTruthy();
    // Pro 1 is on the screen behind the sheet and in the sheet's list until the search.
    expect(screen.getAllByLabelText('Pro 1')).toHaveLength(2);
    fireEvent.changeText(screen.getByLabelText('Search conversations'), 'pro 6');
    expect(screen.getAllByLabelText('Pro 1')).toHaveLength(1);
    fireEvent.press(screen.getByLabelText('Pro 6'));
    await flush();
    // The sheet closes and the chosen conversation is on the screen, ready to send.
    expect(screen.queryByText('Choose a conversation')).toBeNull();
    expect(screen.getByLabelText('Pro 6')).toBeChecked();
    expect(screen.getByLabelText('Send board')).toBeTruthy();
  });

  it('B-05 / Already shared here', async () => {
    shareRoutes([conversation(2), conversation(1)], [liveShare(1)]);
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByText('Shared with 1 conversation')).toBeTruthy();
    expect(screen.getByText('Shared')).toBeTruthy();
    expect(screen.getByLabelText('Stop sharing here')).toBeTruthy();
    // Current shares are listed first.
    const radios = screen.getAllByRole('radio').map((r) => r.props.accessibilityLabel as string);
    expect(radios[0]).toBe('Pro 1');
    // "What they'll see" collapses to its first line with More.
    expect(screen.queryByText(/They can't edit the board/)).toBeNull();
    fireEvent.press(screen.getByLabelText('More'));
    expect(screen.getByText(/They can't edit the board/)).toBeTruthy();
  });

  it('B-05 / Stop sharing Dialog', async () => {
    shareRoutes([conversation(1)], [liveShare(1)]);
    const deletes: string[] = [];
    routes[`DELETE /boards/${B1}/shares/${uuid(0x501)}`] = () => {
      deletes.push('x');
      return undefined;
    };
    await show(<ShareBoardScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Stop sharing here'));
    expect(screen.getByText('Stop sharing in this conversation?')).toBeTruthy();
    expect(
      screen.getByText(
        "The card stays in the conversation, but Pro 1 won't be able to open the board.",
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Keep sharing'));
    expect(deletes).toHaveLength(0);
    fireEvent.press(screen.getByLabelText('Stop sharing here'));
    fireEvent.press(screen.getByLabelText('Stop sharing'));
    await flush();
    expect(deletes).toHaveLength(1);
    expect(screen.getByText('Private. Only you can see this board.')).toBeTruthy();
  });

  it('B-05 / Conversation closed meanwhile', async () => {
    shareRoutes([conversation(1), conversation(2)]);
    routes[`POST /boards/${B1}/shares`] = fail(
      new ApiError('BOARD_SHARE_TARGET_INVALID', 422, 'r', { reason: 'closed' }),
    );
    await show(<ShareBoardScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Pro 1'));
    fireEvent.press(screen.getByLabelText('Send board'));
    await flush();
    expect(screen.getByText('That conversation is closed. Choose another.')).toBeTruthy();
    expect(screen.getByLabelText('Pro 1')).toBeDisabled();
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByLabelText('Send board')).toBeNull();
  });

  it('B-05 / Loading', async () => {
    routes[`GET /boards/${B1}`] = () => new Promise(() => undefined);
    routes['GET /conversations'] = () => new Promise(() => undefined);
    routes[`GET /boards/${B1}/shares`] = () => new Promise(() => undefined);
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByTestId('share-loading').children).toHaveLength(3);
  });

  it('B-05 / Offline', async () => {
    shareRoutes([conversation(1), conversation(2)]);
    await show(<ShareBoardScreen id={B1} />);
    goOffline();
    await flush();
    expect(screen.getByText('Sharing needs a connection.')).toBeTruthy();
    expect(screen.getAllByText("You're offline").length).toBeGreaterThanOrEqual(3);
    expect(screen.getByLabelText('Pro 1')).toBeDisabled();
  });

  it('B-05 / Sending', async () => {
    shareRoutes([conversation(1)]);
    routes[`POST /boards/${B1}/shares`] = () => new Promise(() => undefined);
    await show(<ShareBoardScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Pro 1'));
    fireEvent.press(screen.getByLabelText('Send board'));
    await flush();
    expect(screen.getByText('Sending')).toBeTruthy();
    expect(screen.getByLabelText('Add a message (optional)').props.editable).toBe(false);
  });

  it('B-05 / Disabled conversations', async () => {
    shareRoutes([
      conversation(1),
      conversation(2, { status: 'declined', can_send: false, read_only_reason: 'declined' }),
      conversation(3, { status: 'closed', can_send: false, read_only_reason: 'closed' }),
      conversation(4, { can_send: false, read_only_reason: 'blocked' }),
    ]);
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByText('Declined')).toBeTruthy();
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.getAllByText("You can't send to this conversation")).toHaveLength(2);
    expect(screen.getByLabelText('Pro 2')).toBeDisabled();
    // Blocked either way: absent, so who blocked whom is never shown.
    expect(screen.queryByLabelText('Pro 4')).toBeNull();
    // Rows carry the category line.
    expect(screen.getAllByText('Interior Designer').length).toBeGreaterThan(0);
  });

  it("B-05 / Private, first time: What they'll see and the preview row", async () => {
    shareRoutes([conversation(1)]);
    await show(<ShareBoardScreen id={B1} />);
    expect(screen.getByText("What they'll see")).toBeTruthy();
    expect(
      screen.getByText(
        "They will see the board name, your name as Priya M., every item with its source and your notes. They can't edit the board or see your other boards.",
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Preview what they'll see"));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${B1}/preview`);
  });

  it('B-05 / Send failed', async () => {
    shareRoutes([conversation(1)]);
    let posts = 0;
    routes[`POST /boards/${B1}/shares`] = () => {
      posts += 1;
      if (posts === 1) throw new ApiError('UNEXPECTED_RESPONSE', 500, 'r');
      return liveShare(1);
    };
    await show(<ShareBoardScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Pro 1'));
    fireEvent.press(screen.getByLabelText('Send board'));
    await flush();
    expect(
      screen.getByText("We couldn't send the board. Check your connection and try again."),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Try again'));
    await flush();
    expect(posts).toBe(2);
    expect(mockReplace).toHaveBeenCalledWith(`/messages/${uuid(0xc01)}`);
  });

  it('B-05 / Sent, owner side in M-02', async () => {
    shareRoutes([conversation(1)]);
    routes[`POST /boards/${B1}/shares`] = () => liveShare(1);
    await show(<ShareBoardScreen id={B1} />);
    fireEvent.press(screen.getByLabelText('Pro 1'));
    fireEvent.press(screen.getByLabelText('Send board'));
    await flush();
    expect(screen.getByText('Board shared with Pro 1')).toBeTruthy();
    expect(mockReplace).toHaveBeenCalledWith(`/messages/${uuid(0xc01)}`);
    // B-02 shows "Shared with Pro 1 in Messages." once on the next visit.
    expect(takeSharedWith(B1)).toBe('Pro 1');
  });

  it('B-05 / Signed out, return', async () => {
    shareRoutes([conversation(1)]);
    routes['GET /conversations'] = fail(expired());
    await show(<ShareBoardScreen id={B1} />);
    expect(startGated).toHaveBeenCalledWith(
      'You were signed out. Sign in again to finish sharing this board.',
      `/boards/${B1}`,
    );
    expect(mockAuth.forget).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
  });
});

// ---------------------------------------------------------------------------------------------
// 10.3: the board card in M-02

describe('A3 BoardMessageCard (phase 10.3)', () => {
  const ctx: RenderContext = {
    viewer: 'homeowner',
    counterpartFirst: 'Ananya',
    readOnly: false,
    offline: false,
  };
  const boardMessage = (state: 'active' | 'revoked'): Message => ({
    ...KIT_MESSAGES[0]!,
    kind: 'board',
    body: null,
    sender: 'counterpart',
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

  it('BoardMessageCard / Board, view only, and B-05 / Sent, recipient side: "Open board"', async () => {
    const onOpenBoard = jest.fn();
    const r = await show(<>{renderMessage(boardMessage('active'), { ...ctx, onOpenBoard })}</>);
    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.getByTestId('card-open-row')).toBeTruthy();
    expect(screen.getByText('Open board')).toBeTruthy();
    r.unmount();
    await show(<>{renderMessage(boardMessage('revoked'), { ...ctx, onOpenBoard })}</>);
    expect(screen.queryByText('Open board')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// 10.3: B-06 Shared board view

const shared = (over: Partial<SharedBoardDetail> = {}): SharedBoardDetail => ({
  ...card({ item_count: 4 }),
  items: [
    ideaItem(0),
    ideaItem(1, { state: 'unavailable', idea: null }),
    noteItem(2, 'Keep the window seat'),
    {
      ...ideaItem(3),
      kind: 'colour_swatch',
      idea: null,
      swatch: { hex: '#c8b8a6', name: 'Limewash sand' },
    },
  ],
  palette,
  read_only: true,
  owner_name: 'Priya M.',
  conversation_id: CONV,
  ...over,
});
const SHARED_PATH = `GET /shared-boards/by-conversation/${CONV}/${B1}`;

describe('A3 B-06 Shared board view (phase 10.3)', () => {
  it('B-06 / Blocked, or owner suspended', async () => {
    routes[SHARED_PATH] = fail(new ApiError('BOARD_SHARE_NOT_FOUND', 404, 'r'));
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText('This board is no longer shared')).toBeTruthy();
    expect(screen.queryByText(/Priya|Living room/)).toBeNull();
    fireEvent.press(screen.getByLabelText('Discover professionals'));
    expect(mockReplace).toHaveBeenCalledWith('/');
    fireEvent.press(screen.getByLabelText('Go to Home'));
    expect(mockReplace).toHaveBeenCalledWith('/home');
  });

  it('B-06 / Error', async () => {
    routes[SHARED_PATH] = fail(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText("We couldn't open this board")).toBeTruthy();
    expect(screen.getByLabelText('Try again')).toBeTruthy();
  });

  it('B-06 / Loading', async () => {
    routes[SHARED_PATH] = () => new Promise(() => undefined);
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByTestId('shared-loading')).toBeTruthy();
  });

  it('B-06 / From conversation, professional viewer', async () => {
    mockAuth.state = {
      kind: 'signed_in',
      me: { ...ME, roles: ['professional'], active_role: 'professional' },
    };
    routes[SHARED_PATH] = () => shared();
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByLabelText('All 2')).toBeTruthy();
    expect(screen.getByLabelText('Ideas 1')).toBeTruthy();
    expect(screen.getByLabelText('Swatches 1')).toBeTruthy();
    expect(screen.queryByText(/Shared with you\. You can view this board/)).toBeNull();
    expect(screen.getByLabelText('More options, Report board')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Message Priya M.'));
    expect(mockBack).toHaveBeenCalled();
    // M-02 focuses the composer when it is back in front.
    expect(takeComposerFocus(CONV)).toBe(true);
  });

  it("B-06 / Homeowner viewing a professional's board", async () => {
    routes[SHARED_PATH] = () => shared({ owner_name: 'Ananya Sethi' });
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText('Shared by Ananya Sethi')).toBeTruthy();
    expect(screen.getByLabelText('Message Ananya Sethi')).toBeTruthy();
  });

  it('B-06 / Long notes', async () => {
    const notes = [0, 1, 2, 3, 4].map((n) => noteItem(10 + n, `Note number ${n + 1}`));
    routes[SHARED_PATH] = () => shared({ item_count: 5, items: notes });
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.getByText('Note number 3')).toBeTruthy();
    expect(screen.queryByText('Note number 4')).toBeNull();
    fireEvent.press(screen.getByLabelText('Show all 5 notes'));
    expect(screen.getByText('Note number 5')).toBeTruthy();
  });

  it('B-06 / Offline, cached', async () => {
    writeCache(`boards:shared:${CONV}:${B1}`, shared());
    routes[SHARED_PATH] = fail(new NetworkError('r', false));
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    await flush();
    expect(screen.getByText(/^3 items · Living room · Last updated /)).toBeTruthy();
    expect(screen.queryByText(/Updated .* 2026/)).toBeNull();
  });

  it('B-06 / Offline, never opened', async () => {
    routes[SHARED_PATH] = fail(new NetworkError('r', false));
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    await flush();
    expect(screen.getByText("This board isn't available offline.")).toBeTruthy();
    expect(screen.getByText('Open it again when you are back online.')).toBeTruthy();
  });

  it('B-06 / Owner preview', async () => {
    routes[`GET /boards/${B1}`] = () =>
      detail({
        items: [ideaItem(0), ideaItem(1, { state: 'unavailable', idea: null }), noteItem(2, 'Hi')],
      });
    await show(<SharedBoardScreen boardId={B1} preview />);
    expect(screen.getByText('Preview. This is what people you share with see.')).toBeTruthy();
    expect(screen.getByText('Shared by Priya M.')).toBeTruthy();
    expect(screen.getByText('Not shown to others')).toBeTruthy();
    expect(screen.queryByLabelText(/^Message /)).toBeNull();
    expect(screen.queryByLabelText('More options, Report board')).toBeNull();
    fireEvent.press(screen.getByLabelText('Close'));
    expect(mockBack).toHaveBeenCalled();
  });

  it('B-06 / Report board, then Reported (D-MB3-11)', async () => {
    const reports: unknown[] = [];
    routes[SHARED_PATH] = () => shared();
    routes['POST /reports'] = (o) => {
      reports.push(o?.body);
      return { id: uuid(0x777), status: 'open' };
    };
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    fireEvent.press(screen.getByLabelText('More options, Report board'));
    fireEvent.press(screen.getByText('Report board'));
    await flush();
    expect(screen.getByText('Report this board')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Spam'));
    fireEvent.press(screen.getByLabelText('Send report'));
    await flush();
    expect(reports).toEqual([
      { target_type: 'board', target_id: B1, reason: 'spam', source_screen_id: 'B-06' },
    ]);
    expect(screen.getByText('Thanks. Our team will review this board.')).toBeTruthy();
  });

  it('B-06 / Report board is never offered to the owner', async () => {
    writeCache(BOARD_LIST_CACHE, { data: [card()], next_cursor: null });
    routes[SHARED_PATH] = () => shared();
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    await flush();
    expect(screen.queryByLabelText('More options, Report board')).toBeNull();
    expect(screen.queryByLabelText(/^Message /)).toBeNull();
  });

  it('B-06 / Unavailable item omitted', async () => {
    routes[SHARED_PATH] = () => shared();
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    // Four items, one gone: the count, the chips and the grid leave it out.
    expect(screen.getByText(/^3 items · Living room · Updated /)).toBeTruthy();
    expect(screen.getByLabelText('All 2')).toBeTruthy();
    expect(screen.queryByText('No longer available on Tatva')).toBeNull();
  });

  it('B-06 / Viewer suspended', async () => {
    mockAuth.state = { kind: 'signed_in', me: { ...ME, status: 'suspended' } };
    routes[SHARED_PATH] = () => shared();
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(
      screen.getByText('Your account is suspended, so you can view boards but not send messages.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('See why')).toBeTruthy();
    expect(screen.queryByLabelText(/^Message /)).toBeNull();
    expect(screen.queryByLabelText('More options, Report board')).toBeNull();
  });
});

// =============================================================================================
// A4 (Part 11, phase 11.4): the canvas entry points the tatva-boards frames draw on B-01, B-02,
// B-03 and B-06 (`phases/.a4-frame-audit.txt`, "A4 entry frames").

const canvasView = (placements: number): BoardCanvasView => ({
  canvas: {
    board_id: B1,
    version: placements > 0 ? 2 : 0,
    orientation: 'portrait',
    background: 'ivory',
    placements: Array.from({ length: placements }, (_, i) => ({
      id: `p_${String(i).padStart(10, '0')}`,
      kind: 'item' as const,
      item_id: uuid(0x100 + i),
      x: 24 + i * 40,
      y: 24,
      w: 200,
      h: 150,
      crop: null,
      keep_proportions: true,
      caption: true,
    })),
    updated_at: placements > 0 ? T0 : null,
  },
  board_name: 'Living room, Sector 56',
  items: detail().items,
  limits: { placements: 60, large_at: 30, undo_steps: 50 },
  export_enabled: true,
  read_only: false,
  dropped: 0,
});

describe('A4 entry points (phase 11.4)', () => {
  it('B-02 / Default, first view: with no canvas the sticky bar and the action row read Arrange on canvas and open B-04', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`GET /boards/${B1}/canvas`] = () => canvasView(0);
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getByTestId('canvas-sticky')).toBeTruthy();
    expect(screen.getAllByText('Arrange on canvas')).toHaveLength(2);
    fireEvent.press(within(screen.getByTestId('canvas-sticky')).getByText('Arrange on canvas'));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${B1}/canvas`);
  });

  it('B-02 / Canvas arrangement exists: the bar reads Open canvas, the thumbnail shows and the overflow Present opens B-07', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`GET /boards/${B1}/canvas`] = () => canvasView(2);
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.getAllByText('Open canvas')).toHaveLength(2);
    expect(screen.getByTestId('canvas-thumbnail')).toBeTruthy();
    openBarMenu();
    fireEvent.press(screen.getByText('Present'));
    expect(mockPush).toHaveBeenCalledWith(`/boards/${B1}/present`);
  });

  it('B-02 / Board overflow: Present is disabled with Arrange the board on canvas first until a canvas exists', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`GET /boards/${B1}/canvas`] = () => canvasView(0);
    await show(<BoardDetailScreen id={B1} />);
    openBarMenu();
    expect(screen.getByText('Present')).toBeTruthy();
    expect(screen.getByText('Arrange the board on canvas first')).toBeTruthy();
    fireEvent.press(screen.getByText('Present'));
    expect(mockPush).not.toHaveBeenCalledWith(`/boards/${B1}/present`);
  });

  it('B-02 / First time, coach line: shows once and dismisses for good', async () => {
    routes[`GET /boards/${B1}`] = () => detail();
    routes[`GET /boards/${B1}/canvas`] = () => canvasView(0);
    const r = await show(<BoardDetailScreen id={B1} />);
    expect(
      screen.getByText('Arrange on canvas lays your board out freely, ready to present.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Dismiss tip'));
    expect(screen.queryByTestId('coach-line')).toBeNull();
    r.unmount();
    await show(<BoardDetailScreen id={B1} />);
    expect(screen.queryByTestId('coach-line')).toBeNull();
  });

  it('B-03 / Delete, shared board: the sentence names the canvas layout', async () => {
    routes[`GET /boards/${B1}`] = () =>
      editDetail({ shares: { conversation_count: 1, link_active: false } });
    routes[`GET /boards/${B1}/canvas`] = () => canvasView(1);
    await show(<BoardEditor boardId={B1} />);
    fireEvent.press(screen.getByLabelText('Delete board'));
    expect(
      screen.getByText(/notes, swatches and canvas layout\. Ideas stay where they came from\./),
    ).toBeTruthy();
  });

  it('B-01 / First board tip: after the first board is created the tip Toast shows once', async () => {
    routes['POST /boards'] = () => detail({ items: [], item_count: 0 });
    routes['GET /boards/limits'] = () => LIMITS({ boards: { used: 1, limit: 50 } });
    await show(<BoardEditor />);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Living room, Sector 56');
    fireEvent.press(screen.getByText('Create board'));
    await flush();
    expect(screen.getByText('Board created')).toBeTruthy();
    expect(mockRequest.mock.calls.some(([p]) => p === '/boards/limits')).toBe(true);
  });

  it('B-06 / From conversation, professional viewer: View arrangement opens the read-only B-07', async () => {
    routes[SHARED_PATH] = () => shared();
    routes[`${SHARED_PATH}/canvas`] = () => ({
      canvas: canvasView(1).canvas,
      board_name: 'Living room, Sector 56',
      items: detail().items,
      owner_name: 'Priya M.',
      read_only: true,
    });
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    fireEvent.press(screen.getByText('View arrangement'));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/boards/shared/[id]/present',
      params: { id: B1, conversationId: CONV },
    });
  });

  it('B-06 / no arrangement: no View arrangement row', async () => {
    routes[SHARED_PATH] = () => shared();
    await show(<SharedBoardScreen boardId={B1} conversationId={CONV} />);
    expect(screen.queryByText('View arrangement')).toBeNull();
  });
});
