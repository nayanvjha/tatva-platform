import { act, renderHook } from '@testing-library/react-native';
import { BoardDetail as BoardDetailSchema, BoardList as BoardListSchema } from '@tatva/contracts';
import type { BoardDetail, BoardList } from '@tatva/contracts';
import type * as ApiModule from '@/lib/api';
import {
  boardCacheKey,
  boardProblemOf,
  boardsApi,
  BOARD_LIST_CACHE,
  currentAppFlags,
  loadBoard,
  loadBoardList,
  refreshAppFlags,
  resetAppFlags,
  shareTargetLine,
  useAppFlags,
} from './boards';
import { readCache, writeCache } from './offline-cache';

type RequestOpts = { method?: string; body?: unknown; idempotencyKey?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

const mockFiles = new Map<string, string>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: { uri: 'file:///cache/' } },
  File: class {
    name: string;
    constructor(_dir: unknown, name: string) {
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

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');

const B1 = '00000000-0000-4000-8000-0000000000a1';
const NOW = Date.parse('2026-10-26T06:00:00.000Z');

const card = {
  id: B1,
  name: 'Living room',
  room_type: 'living' as const,
  cover: null,
  cover_kind: 'empty' as const,
  cover_swatches: [],
  thumbs: [],
  item_count: 0,
  tag: null,
  last_edited_at: '2026-10-25T06:00:00.000Z',
};
const list: BoardList = { data: [card], next_cursor: null };
const detail: BoardDetail = {
  ...card,
  items: [],
  palette: [],
  shares: { conversation_count: 0, link_active: false },
};

beforeEach(() => {
  mockRequest.mockReset();
  mockFiles.clear();
  resetAppFlags();
});

describe('boards API paths', () => {
  it('sends ids encoded, the idempotency key on writes and DELETE for removals', async () => {
    mockRequest.mockResolvedValue(undefined);
    await boardsApi.suggestion('kitchen').catch(() => undefined);
    await boardsApi.suggestion(null).catch(() => undefined);
    await boardsApi.addItem(B1, { kind: 'note', note_text: 'Brass' }, 'k-1');
    await boardsApi.removeItem(B1, 'i/1');
    await boardsApi.shared('c1', B1);
    expect(mockRequest.mock.calls.map((c) => c[0])).toEqual([
      '/boards/suggestion?room_type=kitchen',
      '/boards/suggestion',
      `/boards/${B1}/items`,
      `/boards/${B1}/items/i%2F1`,
      `/shared-boards/by-conversation/c1/${B1}`,
    ]);
    expect(mockRequest.mock.calls[2]![1]).toMatchObject({ method: 'POST', idempotencyKey: 'k-1' });
    expect(mockRequest.mock.calls[3]![1]).toMatchObject({ method: 'DELETE' });
  });
});

describe('offline copies (B-01, B-02)', () => {
  it('keeps the list and falls back to it offline with its saved time', async () => {
    mockRequest.mockResolvedValueOnce(list);
    const fresh = await loadBoardList(NOW);
    expect(fresh.fromCache).toBe(false);
    expect((await readCache(BOARD_LIST_CACHE, BoardListSchema, NOW))?.value).toEqual(list);

    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    const offline = await loadBoardList(NOW + 60_000);
    expect(offline).toEqual({
      value: list,
      loadedAt: new Date(NOW).toISOString(),
      fromCache: true,
    });
  });

  it('offline with no copy, and any non-network error, rethrows', async () => {
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    await expect(loadBoardList(NOW)).rejects.toBeInstanceOf(NetworkError);
    writeCache(BOARD_LIST_CACHE, list, new Date(NOW));
    mockRequest.mockRejectedValueOnce(new ApiError('UNEXPECTED_RESPONSE', 500, 'r'));
    await expect(loadBoardList(NOW)).rejects.toBeInstanceOf(ApiError);
  });

  it('a 404 forgets the board copy so a deleted board never opens offline', async () => {
    writeCache(boardCacheKey(B1), detail, new Date(NOW));
    mockRequest.mockRejectedValueOnce(new ApiError('BOARD_NOT_FOUND', 404, 'r'));
    await expect(loadBoard(B1, NOW)).rejects.toBeInstanceOf(ApiError);
    expect(await readCache(boardCacheKey(B1), BoardDetailSchema, NOW)).toBeNull();
  });

  it('an expired copy is not shown', async () => {
    writeCache(boardCacheKey(B1), detail, new Date(NOW));
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    await expect(loadBoard(B1, NOW + 25 * 60 * 60 * 1000)).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('boardProblemOf', () => {
  it('maps the board errors the screens draw', () => {
    expect(boardProblemOf(new NetworkError('r', false))).toEqual({ kind: 'offline' });
    expect(boardProblemOf(new ApiError('NOT_FOUND', 404, 'r'))).toEqual({ kind: 'not_found' });
    expect(boardProblemOf(new ApiError('BOARD_LIMIT_REACHED', 422, 'r', { limit: 50 }))).toEqual({
      kind: 'board_limit',
      limit: 50,
    });
    expect(boardProblemOf(new ApiError('BOARD_ITEM_EXISTS', 409, 'r'))).toEqual({
      kind: 'duplicate',
    });
    expect(
      boardProblemOf(
        new ApiError('BOARD_SHARE_TARGET_INVALID', 422, 'r', { reason: 'awaiting_reply' }),
      ),
    ).toEqual({ kind: 'share_target', reason: 'awaiting_reply' });
    expect(shareTargetLine('awaiting_reply')).toBe('You can share boards once they have replied.');
    expect(boardProblemOf(new Error('x'))).toEqual({ kind: 'failed' });
  });
});

const on = { state: 'on', missing: [] };
describe('GET /app/features as the four app flags (EC-003)', () => {
  it('starts off, turns on when the API says so, and a failed read keeps the last answer', async () => {
    expect(currentAppFlags()).toEqual({
      canvas: false,
      boards: false,
      canvas_prefs: false,
      ai: false,
    });
    mockRequest.mockResolvedValueOnce({ flags: { collections: on } });
    await refreshAppFlags();
    expect(currentAppFlags()).toEqual({
      canvas: false,
      boards: true,
      canvas_prefs: false,
      ai: false,
    });
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    await refreshAppFlags();
    expect(currentAppFlags()).toMatchObject({ canvas: false, boards: true });
  });

  it('an older API without the route is read through GET /app/flags', async () => {
    mockRequest
      .mockRejectedValueOnce(new Error('404'))
      .mockResolvedValueOnce({ canvas: true, boards: false, canvas_prefs: false, ai: false });
    await refreshAppFlags();
    expect(currentAppFlags()).toEqual({
      canvas: true,
      boards: false,
      canvas_prefs: false,
      ai: false,
    });
    expect(mockRequest).toHaveBeenLastCalledWith('/app/flags', expect.anything());
  });

  it('the hook reads once and updates its screen', async () => {
    mockRequest.mockResolvedValueOnce({ flags: { inspiration_feed: on, collections: on } });
    const { result } = renderHook(() => useAppFlags());
    expect(result.current).toEqual({
      canvas: false,
      boards: false,
      canvas_prefs: false,
      ai: false,
    });
    await act(async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });
    expect(result.current).toMatchObject({ canvas: true, boards: true });
    expect(mockRequest).toHaveBeenCalledWith('/app/features', expect.anything());
  });
});
