import { act, renderHook } from '@testing-library/react-native';
import type * as ApiModule from '@/lib/api';
import {
  fieldState,
  filterGroups,
  listPath,
  NO_FILTERS,
  problemOf,
  sameFilters,
  searchBody,
  useLiveCount,
  useResults,
  withoutInvalid,
  type Filters,
} from './discovery';
import { CACHE_TTL_MS, cacheFileName, readCache, writeCache } from './offline-cache';
import { EVENTS_PER_CALL, flushEvents, resetAnalytics, track } from './analytics';

type RequestOpts = { method?: string; body?: unknown };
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

/** Lets pending promises and the effects they start settle; optionally moves fake time. */
const flush = async (ms = 0) => {
  await act(async () => {
    if (ms) jest.advanceTimersByTime(ms);
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
};

const { ApiError, NetworkError } = jest.requireActual<typeof ApiModule>('@/lib/api');
const CAT = '00000000-0000-4000-8000-000000000010';
const L1 = '00000000-0000-4000-8000-000000000020';
const L2 = '00000000-0000-4000-8000-000000000021';
const F: Filters = { categoryId: CAT, localityIds: [L1, L2], minYears: 5 };

const card = (n: number) => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
  slug: `pro-${n}`,
  display_name: `Pro ${n}`,
  business_name: null,
  primary_category: { id: CAT, slug: 'carpenters', name: 'Carpenter' },
  categories: [{ id: CAT, slug: 'carpenters', name: 'Carpenter' }],
  localities: [],
  years_experience: null,
  cover: null,
  verified_at: '2026-08-12T05:30:00.000Z',
  first_reply_median_s: null,
  is_sample: false,
});
const META = {
  ordering_explained: 'One.\nTwo.',
  result_count: 2,
  match: {
    matched_kind: 'none',
    matched_category_id: null,
    matched_service_id: null,
    matched_locality_id: null,
  },
  suggestions: null,
};
const page = (n: number, next: string | null = null) => ({
  data: Array.from({ length: n }, (_, i) => card(i + 1)),
  next_cursor: next,
  meta: META,
});

beforeEach(() => {
  mockRequest.mockReset();
  mockFiles.clear();
  resetAnalytics();
});

describe('request shapes (MVP-D-077)', () => {
  it('puts ids and enums in the list URL, and the text only in the search body', () => {
    expect(listPath(NO_FILTERS)).toBe('/professionals');
    expect(listPath(F, { cursor: 'abc' })).toBe(
      `/professionals?category=${CAT}&locality=${L1}&locality=${L2}&years_min=5&cursor=abc`,
    );
    expect(listPath(F, { countOnly: true })).toContain('count_only=true');
    expect(searchBody('wardrobe', F, { countOnly: true })).toEqual({
      q: 'wardrobe',
      category: CAT,
      locality: [L1, L2],
      years_min: 5,
      count_only: true,
    });
    expect(searchBody('wardrobe', NO_FILTERS)).toEqual({ q: 'wardrobe' });
  });

  it('counts filter groups and compares filters', () => {
    expect(filterGroups(F)).toBe(3);
    expect(filterGroups(NO_FILTERS)).toBe(0);
    expect(sameFilters(F, { ...F, localityIds: [L1, L2] })).toBe(true);
    expect(sameFilters(F, { ...F, localityIds: [L2, L1] })).toBe(false);
  });
});

describe('search field rules (H-31 field states)', () => {
  it('needs 2 characters, refuses digit runs, and notes the 80 limit', () => {
    expect(fieldState('')).toEqual({ note: null, sendable: false });
    expect(fieldState('w')).toEqual({ note: 'short', sendable: false });
    expect(fieldState('wardrobe')).toEqual({ note: null, sendable: true });
    expect(fieldState('987654')).toEqual({ note: 'digits', sendable: false });
    expect(fieldState('call 98765 43210')).toEqual({ note: null, sendable: true });
    expect(fieldState('a'.repeat(80))).toEqual({ note: 'too_long', sendable: true });
  });
});

describe('problemOf', () => {
  it('names offline, rate limited with the wait, unknown filters and the rest', () => {
    expect(problemOf(new NetworkError('r', false))).toEqual({ kind: 'offline' });
    expect(problemOf(new NetworkError('r', true))).toEqual({ kind: 'failed' });
    expect(problemOf(new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 19.2 }))).toEqual({
      kind: 'rate_limited',
      seconds: 20,
    });
    const invalid = new ApiError('VALIDATION_FAILED', 400, 'r', {
      fields: [{ path: 'locality', rule: 'unknown_locality' }],
    });
    expect(problemOf(invalid)).toEqual({ kind: 'invalid_filter', fields: ['locality'] });
    expect(withoutInvalid(F, ['locality'])).toEqual({ ...F, localityIds: [] });
    expect(problemOf(new ApiError('INTERNAL_ERROR', 500, 'r'))).toEqual({ kind: 'failed' });
  });
});

describe('offline cache (D-P8-37)', () => {
  it('keeps a copy for 24 hours and forgets it after', async () => {
    const schema = { safeParse: (v: unknown) => ({ success: true as const, data: v }) };
    const t0 = new Date('2026-10-22T10:00:00.000Z');
    writeCache('k', { a: 1 }, t0);
    expect(cacheFileName('k')).toMatch(/^tatva-discovery-[0-9a-f]+\.json$/);
    const hit = await readCache('k', schema as never, t0.getTime() + 1000);
    expect(hit).toEqual({ value: { a: 1 }, savedAt: t0.toISOString() });
    expect(await readCache('k', schema as never, t0.getTime() + CACHE_TTL_MS + 1)).toBeNull();
    expect(mockFiles.size).toBe(0);
  });
  it('reads a broken copy as nothing', async () => {
    mockFiles.set(cacheFileName('x'), '{not json');
    expect(await readCache('x', { safeParse: () => ({ success: true }) } as never)).toBeNull();
  });
});

describe('analytics sender (D-P8-39)', () => {
  it('sends 20 at once, keeps one anonymous id, and never retries', async () => {
    mockRequest.mockResolvedValue({ results: [] });
    for (let i = 0; i < EVENTS_PER_CALL + 1; i++)
      track(
        'category_opened',
        { category_id: CAT, source_screen_id: 'H-30', result_count: i },
        'H-30',
      );
    await flushEvents();
    expect(mockRequest).toHaveBeenCalledTimes(2);
    const [path, opts] = mockRequest.mock.calls[0]!;
    expect(path).toBe('/events');
    const body = opts!.body as {
      anonymous_id: string;
      events: { name: string; screen_id: string }[];
    };
    expect(body.events).toHaveLength(EVENTS_PER_CALL);
    expect(body.events[0]).toMatchObject({
      name: 'category_opened',
      screen_id: 'H-30',
      schema_version: 1,
    });
    const second = mockRequest.mock.calls[1]![1]!.body as { anonymous_id: string };
    expect(second.anonymous_id).toBe(body.anonymous_id);
  });
  it('drops a batch the API refuses', async () => {
    mockRequest.mockRejectedValue(new NetworkError('r', false));
    track('category_opened', { category_id: CAT, source_screen_id: 'H-30', result_count: 1 });
    await flushEvents();
    await flushEvents();
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });
});

describe('useLiveCount (DISCOVERY-003)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('waits 300 ms, counts, and ignores an answer for an older draft', async () => {
    let resolveFirst: (v: unknown) => void = () => undefined;
    mockRequest
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce({ count: 7 });
    const { result, rerender } = renderHook(
      ({ draft }: { draft: Filters }) => useLiveCount(true, draft, null, false),
      { initialProps: { draft: NO_FILTERS } },
    );
    expect(result.current).toEqual({ state: 'counting' });
    await flush(300);
    rerender({ draft: { ...NO_FILTERS, minYears: 3 } });
    await flush(300);
    resolveFirst({ count: 99 });
    await flush();
    expect(result.current).toEqual({ state: 'ready', total: 7 });
    expect(mockRequest.mock.calls[1]![0]).toBe('/professionals?years_min=3&count_only=true');
  });

  it('counts a text search in the body, and says offline without asking', async () => {
    mockRequest.mockResolvedValueOnce({ count: 3 });
    const { result, rerender } = renderHook(
      ({ offline }: { offline: boolean }) => useLiveCount(true, F, 'wardrobe', offline),
      { initialProps: { offline: false } },
    );
    await flush(300);
    expect(mockRequest.mock.calls[0]![0]).toBe('/professionals/search');
    expect(mockRequest.mock.calls[0]![1]!.body).toMatchObject({ q: 'wardrobe', count_only: true });
    expect(result.current).toEqual({ state: 'ready', total: 3 });
    rerender({ offline: true });
    expect(result.current).toEqual({ state: 'offline' });
  });
});

describe('useResults', () => {
  it('loads, pages with the cursor, and keeps the cards while a new source loads', async () => {
    mockRequest.mockResolvedValueOnce(page(2, 'c1')).mockResolvedValueOnce(page(1));
    const { result, rerender } = renderHook(
      ({ f }: { f: Filters }) => useResults({ text: null, filters: f }, { screenId: 'H-30' }),
      { initialProps: { f: NO_FILTERS } },
    );
    expect(result.current.status).toBe('loading');
    await flush();
    expect(result.current.items).toHaveLength(2);
    act(() => result.current.loadMore());
    await flush();
    expect(mockRequest.mock.calls[1]![0]).toBe('/professionals?cursor=c1');
    expect(result.current.items).toHaveLength(3);
    expect(result.current.nextCursor).toBeNull();
    mockRequest.mockImplementationOnce(() => new Promise(() => undefined));
    rerender({ f: { ...NO_FILTERS, minYears: 10 } });
    expect(result.current.searching).toBe(true);
    expect(result.current.items).toHaveLength(3);
  });

  it('offline with nothing loaded shows the offline copy of a list', async () => {
    mockRequest.mockResolvedValueOnce(page(2));
    const first = renderHook(() =>
      useResults({ text: null, filters: NO_FILTERS }, { screenId: 'H-30', cache: true }),
    );
    await flush();
    first.unmount();
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    const { result } = renderHook(() =>
      useResults({ text: null, filters: NO_FILTERS }, { screenId: 'H-30', cache: true }),
    );
    await flush();
    expect(result.current.status).toBe('ready');
    expect(result.current.fromCache).toBe(true);
    expect(result.current.items).toHaveLength(2);
    expect(result.current.problem).toEqual({ kind: 'offline' });
  });

  it('never writes a text search to the cache', async () => {
    mockRequest.mockResolvedValueOnce(page(1));
    renderHook(() =>
      useResults({ text: 'wardrobe', filters: NO_FILTERS }, { screenId: 'H-31', cache: true }),
    );
    await flush();
    expect(mockRequest.mock.calls[0]![0]).toBe('/professionals/search');
    expect(mockFiles.size).toBe(0);
  });

  it('counts down a rate limit and clears it', async () => {
    jest.useFakeTimers();
    mockRequest.mockRejectedValueOnce(new ApiError('RATE_LIMITED', 429, 'r', { retry_after_s: 2 }));
    const { result } = renderHook(() =>
      useResults({ text: null, filters: NO_FILTERS }, { screenId: 'H-30' }),
    );
    await flush();
    expect(result.current.waitSeconds).toBe(2);
    expect(result.current.problem).toMatchObject({ kind: 'rate_limited' });
    for (let i = 0; i < 3; i++) await flush(1000);
    expect(result.current.waitSeconds).toBe(0);
    expect(result.current.problem).toBeNull();
    jest.useRealTimers();
  });
});
