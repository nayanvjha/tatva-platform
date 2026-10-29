import {
  CategoryList,
  hasDigitRun,
  HomeContinue,
  HomeFeed,
  HomeownerProfile,
  LocalityList,
  normaliseSearchText,
  PortfolioProjectPublic,
  ProfessionalCount,
  ProfessionalList,
  ProfessionalProfile,
  type Category,
  type DiscoveryMeta,
  type Locality,
  type ProfessionalCard,
} from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ZodType } from 'zod';
import { api, ApiError, NetworkError } from './api';
import { dropCache, readCache, writeCache } from './offline-cache';

/**
 * The app's discovery data layer (P8 phase 3.6, T27): the list and search reads, the live filter
 * count, listed trades and localities, and the error kinds H-30 and H-31 draw. Search text only
 * ever travels in a POST body (MVP-D-077); it is never in a route, a URL or the offline cache.
 */

export type Experience = 3 | 5 | 10 | null;

export interface Filters {
  categoryId: string | null;
  localityIds: string[];
  minYears: Experience;
}

export const NO_FILTERS: Filters = { categoryId: null, localityIds: [], minYears: null };

/** The number of filter groups in use: trade, area, experience ("Filters, 3 active"). */
export function filterGroups(f: Filters): number {
  return (f.categoryId ? 1 : 0) + (f.localityIds.length > 0 ? 1 : 0) + (f.minYears ? 1 : 0);
}

export function sameFilters(a: Filters, b: Filters): boolean {
  return (
    a.categoryId === b.categoryId &&
    a.minYears === b.minYears &&
    a.localityIds.length === b.localityIds.length &&
    a.localityIds.every((id, i) => id === b.localityIds[i])
  );
}

/** `GET /professionals` with structured filters only (ids are not personal and may be in a URL). */
export function listPath(f: Filters, opts: { cursor?: string; countOnly?: boolean } = {}): string {
  const q = new URLSearchParams();
  if (f.categoryId) q.append('category', f.categoryId);
  for (const id of f.localityIds) q.append('locality', id);
  if (f.minYears) q.append('years_min', String(f.minYears));
  if (opts.countOnly) q.append('count_only', 'true');
  if (opts.cursor) q.append('cursor', opts.cursor);
  const s = q.toString();
  return s ? `/professionals?${s}` : '/professionals';
}

export function searchBody(
  text: string,
  f: Filters,
  opts: { cursor?: string; countOnly?: boolean } = {},
): Record<string, unknown> {
  return {
    q: text,
    ...(f.categoryId ? { category: f.categoryId } : {}),
    ...(f.localityIds.length ? { locality: f.localityIds } : {}),
    ...(f.minYears ? { years_min: f.minYears } : {}),
    ...(opts.countOnly ? { count_only: true } : {}),
    ...(opts.cursor ? { cursor: opts.cursor } : {}),
  };
}

export const discoveryApi = {
  list: async (f: Filters, cursor?: string, screenId?: string) =>
    api.request(listPath(f, { cursor }), { schema: ProfessionalList, screenId }),
  search: async (text: string, f: Filters, cursor?: string, screenId?: string) =>
    api.request('/professionals/search', {
      method: 'POST',
      body: searchBody(text, f, { cursor }),
      schema: ProfessionalList,
      screenId,
    }),
  count: async (f: Filters, text: string | null) =>
    text
      ? api.request('/professionals/search', {
          method: 'POST',
          body: searchBody(text, f, { countOnly: true }),
          schema: ProfessionalCount,
        })
      : api.request(listPath(f, { countOnly: true }), { schema: ProfessionalCount }),
  /** Only trades with somebody visible (D-P8-07): a trade is never drawn disabled. */
  trades: async () =>
    api.request('/taxonomy/categories?listed=true', { schema: CategoryList }).then((r) => r.data),
  localities: async () => api.request('/locations', { schema: LocalityList }).then((r) => r.data),
  profile: async (slug: string, screenId?: string) =>
    api.request(`/professionals/${encodeURIComponent(slug)}`, {
      schema: ProfessionalProfile,
      screenId,
    }),
  project: async (id: string, screenId?: string) =>
    api.request(`/portfolio-projects/${encodeURIComponent(id)}`, {
      schema: PortfolioProjectPublic,
      screenId,
    }),
  /** H-10 (homeowners only): listed trades and up to 10 cards near the saved area (D-P8-41). */
  home: async () => api.request('/home', { schema: HomeFeed, screenId: 'H-10' }),
  /** H-11 continue sources, each ok, failed or off (A1, D-A1-01). */
  homeContinue: async () =>
    api.request('/home/continue', { schema: HomeContinue, screenId: 'H-11' }),
  homeArea: async () =>
    api.request('/me/homeowner-profile', { schema: HomeownerProfile }).then((r) => r.locality),
};

// ---------------------------------------------------------------------------------------------
// The search field (H-31 field states 3, 5, 6)

export const SEARCH_MAX = 80; // the field stops at 80; the API accepts 100 (D-P8-14)

export type FieldNote = 'short' | 'too_long' | 'digits' | null;

/** What the field says under itself, and whether the text can be sent. */
export function fieldState(raw: string): { note: FieldNote; sendable: boolean } {
  const text = normaliseSearchText(raw);
  if (hasDigitRun(text)) return { note: 'digits', sendable: false };
  if (text.length === 1) return { note: 'short', sendable: false };
  if (raw.length >= SEARCH_MAX) return { note: 'too_long', sendable: text.length >= 2 };
  return { note: null, sendable: text.length >= 2 };
}

// ---------------------------------------------------------------------------------------------
// Errors as the screens draw them

export type Problem =
  | { kind: 'offline' }
  | { kind: 'rate_limited'; seconds: number }
  | { kind: 'invalid_filter'; fields: ('category' | 'locality')[] }
  | { kind: 'failed' };

export function problemOf(err: unknown): Problem {
  if (err instanceof NetworkError) return err.timedOut ? { kind: 'failed' } : { kind: 'offline' };
  if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
    const s = err.details.retry_after_s;
    return { kind: 'rate_limited', seconds: typeof s === 'number' && s > 0 ? Math.ceil(s) : 60 };
  }
  if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
    const fields = Array.isArray(err.details.fields) ? err.details.fields : [];
    const unknown = fields
      .map((f) => (f as { rule?: unknown }).rule)
      .flatMap((r) =>
        r === 'unknown_category'
          ? ['category' as const]
          : r === 'unknown_locality'
            ? ['locality' as const]
            : [],
      );
    if (unknown.length > 0) return { kind: 'invalid_filter', fields: unknown };
  }
  return { kind: 'failed' };
}

/** Removes the filters the API did not recognise ("Some filters weren't valid and were cleared."). */
export function withoutInvalid(f: Filters, fields: readonly ('category' | 'locality')[]): Filters {
  return {
    ...f,
    categoryId: fields.includes('category') ? null : f.categoryId,
    localityIds: fields.includes('locality') ? [] : f.localityIds,
  };
}

// ---------------------------------------------------------------------------------------------
// Results (H-30 list and H-31)

/** `text` null reads `GET /professionals`; a text runs `POST /professionals/search`. */
export interface Source {
  text: string | null;
  filters: Filters;
}

const sourceKey = (s: Source | null) =>
  s
    ? JSON.stringify([s.text, s.filters.categoryId, s.filters.localityIds, s.filters.minYears])
    : '';

/** The source back from its key, so effects depend on one string and never read stale props. */
function sourceOf(key: string): Source | null {
  if (!key) return null;
  const [text, categoryId, localityIds, minYears] = JSON.parse(key) as [
    string | null,
    string | null,
    string[],
    Experience,
  ];
  return { text, filters: { categoryId, localityIds, minYears } };
}

const cacheKey = (f: Filters) => `list:${JSON.stringify(f)}`;

let lastOrdering: string | null = null;
/** The ordering text from the last list (H-33's "How results are ordered" opens it). */
export function lastOrderingText(): string | null {
  return lastOrdering;
}

export interface Results {
  items: ProfessionalCard[] | null;
  /** First-page meta: count, ordering text, match, suggestions. */
  meta: DiscoveryMeta | null;
  nextCursor: string | null;
  /** loading: nothing to show yet; ready: items shown (maybe stale); failed: nothing to keep. */
  status: 'idle' | 'loading' | 'ready' | 'failed';
  /** A request is running for the current source while earlier items stay. */
  searching: boolean;
  refreshing: boolean;
  problem: Problem | null;
  /** Seconds left while rate limited, else 0. */
  waitSeconds: number;
  /** When the cards on screen were loaded (from the offline copy: when it was saved). */
  loadedAt: string | null;
  fromCache: boolean;
  more: 'idle' | 'loading' | 'failed';
  loadMore: () => void;
  retry: () => void;
  refresh: () => void;
}

interface Page {
  items: ProfessionalCard[];
  meta: DiscoveryMeta | null;
  nextCursor: string | null;
  loadedAt: string;
  fromCache: boolean;
}

/**
 * Pages for one source. A new source keeps the earlier cards on screen while it loads (H-31
 * "Searching"); a stale answer is ignored. Offline with nothing loaded, a list (never a search)
 * falls back to its offline copy.
 */
export function useResults(
  source: Source | null,
  opts: { screenId: string; cache?: boolean },
): Results {
  const { screenId, cache = false } = opts;
  const key = sourceKey(source);
  const [attempt, setAttempt] = useState(0);
  const token = `${attempt}#${key}`;
  const [page, setPage] = useState<Page | null>(null);
  const [settled, setSettled] = useState<{ token: string; problem: Problem | null } | null>(null);
  const [moreState, setMoreState] = useState<{ token: string; state: 'loading' | 'failed' } | null>(
    null,
  );
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [limitedUntil, setLimitedUntil] = useState(0);
  const [now, setNow] = useState(0);
  const seq = useRef(0);

  const fetchPage = useCallback(
    (s: Source, cursor?: string) =>
      s.text
        ? discoveryApi.search(s.text, s.filters, cursor, screenId)
        : discoveryApi.list(s.filters, cursor, screenId),
    [screenId],
  );

  const limited = useCallback((p: Problem) => {
    if (p.kind !== 'rate_limited') return;
    const t = Date.now();
    setLimitedUntil(t + p.seconds * 1000);
    setNow(t);
  }, []);

  useEffect(() => {
    const s = sourceOf(key);
    if (!s) return;
    const my = ++seq.current;
    const here = `${attempt}#${key}`;
    fetchPage(s)
      .then((res) => {
        if (my !== seq.current) return;
        setPage({
          items: res.data,
          meta: res.meta,
          nextCursor: res.next_cursor,
          loadedAt: new Date().toISOString(),
          fromCache: false,
        });
        setSettled({ token: here, problem: null });
        if (res.meta?.ordering_explained) lastOrdering = res.meta.ordering_explained;
        if (cache && !s.text) writeCache(cacheKey(s.filters), res);
      })
      .catch(async (err: unknown) => {
        if (my !== seq.current) return;
        const p = problemOf(err);
        limited(p);
        if (p.kind === 'offline' && cache && !s.text) {
          const copy = await readCache(cacheKey(s.filters), ProfessionalList);
          if (my !== seq.current) return;
          if (copy)
            setPage(
              (prev) =>
                prev ?? {
                  items: copy.value.data,
                  meta: copy.value.meta,
                  nextCursor: null,
                  loadedAt: copy.savedAt,
                  fromCache: true,
                },
            );
        }
        setSettled({ token: here, problem: p });
      });
  }, [key, attempt, cache, fetchPage, limited]);

  // The rate-limit wait counts down once a second.
  useEffect(() => {
    if (limitedUntil <= now) return;
    const t = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(t);
  }, [limitedUntil, now]);
  const waitSeconds = Math.max(0, Math.ceil((limitedUntil - now) / 1000));

  const current = settled?.token === token ? settled : null;
  const searching = source !== null && current === null;
  const raw = current?.problem ?? null;
  const problem =
    raw?.kind === 'rate_limited' && waitSeconds === 0
      ? null
      : (raw ?? (waitSeconds > 0 ? { kind: 'rate_limited' as const, seconds: waitSeconds } : null));
  const status: Results['status'] = !source
    ? 'idle'
    : page
      ? 'ready'
      : current?.problem
        ? 'failed'
        : 'loading';
  const more = moreState?.token === token ? moreState.state : 'idle';

  const loadMore = useCallback(() => {
    const s = sourceOf(key);
    const cursor = page?.nextCursor;
    if (!s || !cursor || more === 'loading') return;
    const my = seq.current;
    setMoreState({ token, state: 'loading' });
    fetchPage(s, cursor)
      .then((res) => {
        if (my !== seq.current) return;
        setPage((prev) =>
          prev
            ? { ...prev, items: [...prev.items, ...res.data], nextCursor: res.next_cursor }
            : prev,
        );
        setMoreState(null);
      })
      .catch((err: unknown) => {
        if (my !== seq.current) return;
        limited(problemOf(err));
        setMoreState({ token, state: 'failed' });
      });
  }, [key, token, page, more, fetchPage, limited]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const refresh = useCallback(() => {
    setRefreshToken(`${attempt + 1}#${key}`);
    setAttempt((a) => a + 1);
  }, [attempt, key]);

  return {
    items: page?.items ?? null,
    meta: page?.meta ?? null,
    nextCursor: page?.nextCursor ?? null,
    status,
    searching,
    refreshing: searching && refreshToken === token,
    problem,
    waitSeconds,
    loadedAt: page?.loadedAt ?? null,
    fromCache: page?.fromCache ?? false,
    more,
    loadMore,
    retry,
    refresh,
  };
}

// ---------------------------------------------------------------------------------------------
// Live count in the filter sheet (H-31, DISCOVERY-003)

export const COUNT_DEBOUNCE_MS = 300; // D-P8-16

export type LiveCount =
  | { state: 'counting' }
  | { state: 'ready'; total: number }
  | { state: 'failed' }
  | { state: 'offline' };

/** Debounced 300 ms; a newer draft replaces an answer still on its way. */
export function useLiveCount(
  open: boolean,
  draft: Filters,
  text: string | null,
  offline: boolean,
): LiveCount {
  const key = sourceKey({ text, filters: draft });
  const [result, setResult] = useState<{ key: string; count: LiveCount } | null>(null);
  useEffect(() => {
    if (!open || offline) return;
    const s = sourceOf(key)!;
    let active = true;
    const t = setTimeout(() => {
      discoveryApi
        .count(s.filters, s.text)
        .then((r) => active && setResult({ key, count: { state: 'ready', total: r.count } }))
        .catch(() => active && setResult({ key, count: { state: 'failed' } }));
    }, COUNT_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [open, key, offline]);
  if (offline) return { state: 'offline' };
  return result?.key === key ? result.count : { state: 'counting' };
}

// ---------------------------------------------------------------------------------------------
// Trades, localities and the homeowner's saved area

let tradesCache: Category[] | null = null;
let localitiesCache: Locality[] | null = null;

function useLoaded<T>(load: () => Promise<T>, cached: () => T | null, keep: (v: T) => void) {
  const [value, setValue] = useState<T | null>(cached);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    load()
      .then((v) => {
        keep(v);
        if (active) {
          setValue(v);
          setFailed(false);
        }
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
    // load, cached and keep are module functions, stable for the app's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((a) => a + 1);
  }, []);
  return { value, failed, retry };
}

export function useListedTrades() {
  return useLoaded(
    discoveryApi.trades,
    () => tradesCache,
    (v) => (tradesCache = v),
  );
}

export function useLocalities() {
  return useLoaded(
    discoveryApi.localities,
    () => localitiesCache,
    (v) => (localitiesCache = v),
  );
}

// ---------------------------------------------------------------------------------------------
// Profile and project reads (H-32, H-34)

const peeks = new Map<string, ProfessionalCard>();
/** A card the person just tapped: H-32 shows its name and cover at once ("arriving from a card"). */
export function peekCard(card: ProfessionalCard): void {
  peeks.set(card.slug, card);
}
export function peekOf(slug: string): ProfessionalCard | null {
  return peeks.get(slug) ?? null;
}

export interface Read<T> {
  data: T | null;
  /** not_found is one state for every cause (PROFILE-017): never a reason. */
  status: 'loading' | 'ready' | 'not_found' | 'failed';
  problem: Problem | null;
  loadedAt: string | null;
  fromCache: boolean;
  retry: () => void;
}

/**
 * One public read with its offline copy (D-P8-37): the copy shows when the device is offline and
 * nothing newer has loaded. A not-available answer drops the copy, so nothing about a removed
 * profile stays on the phone.
 */
export function usePublicRead<T>(
  key: string | null,
  load: () => Promise<T>,
  schema: ZodType<T>,
): Read<T> {
  const [attempt, setAttempt] = useState(0);
  const token = `${attempt}#${key ?? ''}`;
  const [state, setState] = useState<{
    token: string;
    data: T | null;
    status: Read<T>['status'];
    problem: Problem | null;
    loadedAt: string | null;
    fromCache: boolean;
  } | null>(null);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (!key) return;
    let active = true;
    const here = `${attempt}#${key}`;
    loader
      .current()
      .then((data) => {
        if (!active) return;
        writeCache(key, data);
        setState({
          token: here,
          data,
          status: 'ready',
          problem: null,
          loadedAt: new Date().toISOString(),
          fromCache: false,
        });
      })
      .catch(async (err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.code === 'NOT_FOUND') {
          dropCache(key);
          setState({
            token: here,
            data: null,
            status: 'not_found',
            problem: null,
            loadedAt: null,
            fromCache: false,
          });
          return;
        }
        const p = problemOf(err);
        const copy = p.kind === 'offline' ? await readCache(key, schema) : null;
        if (!active) return;
        setState((prev) => ({
          token: here,
          data: copy?.value ?? (prev?.status === 'ready' ? prev.data : null),
          status: copy || prev?.status === 'ready' ? 'ready' : 'failed',
          problem: p,
          loadedAt: copy?.savedAt ?? prev?.loadedAt ?? null,
          fromCache: !!copy,
        }));
      });
    return () => {
      active = false;
    };
  }, [key, attempt, schema]);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const current = state && state.token.endsWith(`#${key ?? ''}`) ? state : null;
  const settled = current?.token === token;
  return {
    data: current?.data ?? null,
    status: current
      ? settled || current.status === 'ready'
        ? current.status
        : 'loading'
      : 'loading',
    problem: settled ? (current?.problem ?? null) : null,
    loadedAt: current?.loadedAt ?? null,
    fromCache: current?.fromCache ?? false,
    retry,
  };
}

/** Tests only. */
export function resetDiscoveryCache(): void {
  tradesCache = null;
  localitiesCache = null;
  lastOrdering = null;
  peeks.clear();
}
