import {
  LibraryDesignDetail,
  StudioCategoryList,
  StudioDesignDetail,
  StudioDesignList,
  StudioFeedList,
  StudioSearchResult,
  StudioStatus,
  type RoomType,
  type StudioFeedItem,
  type StudioSearchFilters,
} from '@tatva/contracts';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api, NetworkError } from './api';
import type { Cached } from './boards';
import { readCache, writeCache } from './offline-cache';

/**
 * The app's Design Studio data layer (28-DESIGN-STUDIO Phase 1). `GET /studio/status` says whether
 * the Studio is on; it is kept apart from `GET /app/flags`, which installed builds parse strictly
 * (DS-05). With `features.studio` off every other route answers 404.
 */

const enc = encodeURIComponent;

export interface StudioQuery {
  category?: string | null;
  rooms?: readonly RoomType[];
  styles?: readonly string[];
}

/** The feed query string: slugs and enums only, never text (MVP-D-077). */
export function studioPath(query: StudioQuery = {}, cursor?: string | null, limit = 20): string {
  const parts = [`limit=${limit}`];
  if (query.category) parts.push(`category=${enc(query.category)}`);
  for (const r of query.rooms ?? []) parts.push(`room=${enc(r)}`);
  for (const s of query.styles ?? []) parts.push(`style=${enc(s)}`);
  if (cursor) parts.push(`cursor=${enc(cursor)}`);
  return `/studio/designs?${parts.join('&')}`;
}

/**
 * ST-01's feed from TC3.3 (D-TC-46): idea designs and library designs together, with the same
 * query string as `GET /studio/designs`.
 */
export function studioFeedPath(
  query: StudioQuery = {},
  cursor?: string | null,
  limit = 20,
): string {
  return studioPath(query, cursor, limit).replace(/^\/studio\/designs\?/, '/studio/feed?');
}

/** Where a feed item opens: ST-02 for both kinds, on the route for its kind (D-TC-46). */
export function studioItemHref(item: StudioFeedItem): string {
  return item.kind === 'library_design'
    ? `/studio/library/${enc(item.design.id)}`
    : `/studio/${enc(item.design.id)}`;
}

export const studioApi = {
  status: () => api.request('/studio/status', { schema: StudioStatus }),
  categories: () =>
    api.request('/studio/categories', { schema: StudioCategoryList, screenId: 'ST-01' }),
  list: (query: StudioQuery = {}, cursor?: string | null, limit?: number) =>
    api.request(studioPath(query, cursor, limit), { schema: StudioDesignList, screenId: 'ST-01' }),
  detail: (id: string) =>
    api.request(`/studio/designs/${enc(id)}`, { schema: StudioDesignDetail, screenId: 'ST-02' }),
  /** ST-01 (TC3.3): both kinds of design, newest first. */
  feed: (query: StudioQuery = {}, cursor?: string | null, limit?: number) =>
    api.request(studioFeedPath(query, cursor, limit), {
      schema: StudioFeedList,
      screenId: 'ST-01',
    }),
  /** ST-02 for a library design (TC3.3): source, kind and licence attribution, no maker. */
  libraryDetail: (id: string) =>
    api.request(`/studio/library-designs/${enc(id)}`, {
      schema: LibraryDesignDetail,
      screenId: 'ST-02',
    }),
  /** ST-03 (D-TC-13): the text travels only in the POST body; later pages send the cursor back. */
  search: (q: string, filters?: StudioSearchFilters, cursor?: string | null, limit = 20) =>
    api.request('/studio/search', {
      method: 'POST',
      body: {
        q,
        limit,
        ...(filters && Object.keys(filters).length > 0 ? { filters } : {}),
        ...(cursor ? { cursor } : {}),
      },
      schema: StudioSearchResult,
      screenId: 'ST-03',
    }),
};

/**
 * The key ST-01's first page was cached under before TC3.3 (D-TC-17). It holds the old idea-only
 * shape, so it is no longer read; kept so nothing else ever reuses the name.
 */
export const STUDIO_FIRST_PAGE_CACHE = 'studio:first';

/** ST-01's unfiltered first page of the mixed feed, kept for offline reading (D-TC-17, D-TC-46). */
export const STUDIO_FEED_FIRST_PAGE_CACHE = 'studio-feed:first';

const plain = (q: StudioQuery) =>
  !q.category && (q.rooms?.length ?? 0) === 0 && (q.styles?.length ?? 0) === 0;

/** The first page of the mixed feed; the unfiltered one is cached and read back offline. */
export async function loadStudioFirstPage(
  query: StudioQuery = {},
  now = Date.now(),
): Promise<Cached<StudioFeedList>> {
  try {
    const value = await studioApi.feed(query);
    if (plain(query)) writeCache(STUDIO_FEED_FIRST_PAGE_CACHE, value, new Date(now));
    return { value, loadedAt: new Date(now).toISOString(), fromCache: false };
  } catch (err) {
    if (err instanceof NetworkError && plain(query)) {
      const copy = await readCache(STUDIO_FEED_FIRST_PAGE_CACHE, StudioFeedList, now);
      if (copy) return { value: copy.value, loadedAt: copy.savedAt, fromCache: true };
    }
    throw err;
  }
}

// The switch, read once per launch and again on every return to the foreground (the AppFlags
// pattern). Off until the server says otherwise, so nothing shows on a failed read.
let enabled = false;
let loaded = false;
/** The last read failed (offline or an error): readers stop waiting, the Studio stays off. */
let failed = false;
let inflight: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

export function refreshStudioStatus(): Promise<boolean> {
  if (inflight) return inflight;
  inflight = studioApi
    .status()
    .then(
      (s) => {
        enabled = s.enabled;
        loaded = true;
        failed = false;
        for (const l of listeners) l();
        return enabled;
      },
      () => {
        if (!failed && !loaded) {
          failed = true;
          for (const l of listeners) l();
        }
        return enabled;
      },
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Tests only: forget the answer. */
export function resetStudioStatus(): void {
  enabled = false;
  loaded = false;
  failed = false;
  inflight = null;
  listeners.clear();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const OFF = { enabled: false, loaded: false, settled: false } as const;
const OFF_FAILED = { enabled: false, loaded: false, settled: true } as const;
const ON_LOADED = { enabled: true, loaded: true, settled: true } as const;
const OFF_LOADED = { enabled: false, loaded: true, settled: true } as const;
const current = () => (!loaded ? (failed ? OFF_FAILED : OFF) : enabled ? ON_LOADED : OFF_LOADED);

/**
 * Whether the Studio is on for this launch, whether the server has answered yet, and whether a
 * reader may stop waiting (`settled`: answered, or the read failed and the Studio counts as off).
 */
export function useStudioStatus(): { enabled: boolean; loaded: boolean; settled: boolean } {
  const value = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (!loaded) void refreshStudioStatus();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshStudioStatus();
    });
    return () => sub.remove();
  }, []);
  return value;
}

/** Whether the Studio is on for this launch (false until the server says so). */
export function useStudioEnabled(): boolean {
  return useStudioStatus().enabled;
}
