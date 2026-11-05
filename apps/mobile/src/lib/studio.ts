import {
  StudioCategoryList,
  StudioDesignDetail,
  StudioDesignList,
  StudioSearchResult,
  StudioStatus,
  type RoomType,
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

export const studioApi = {
  status: () => api.request('/studio/status', { schema: StudioStatus }),
  categories: () =>
    api.request('/studio/categories', { schema: StudioCategoryList, screenId: 'ST-01' }),
  list: (query: StudioQuery = {}, cursor?: string | null, limit?: number) =>
    api.request(studioPath(query, cursor, limit), { schema: StudioDesignList, screenId: 'ST-01' }),
  detail: (id: string) =>
    api.request(`/studio/designs/${enc(id)}`, { schema: StudioDesignDetail, screenId: 'ST-02' }),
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

/** ST-01's unfiltered first page, kept for offline reading (D-TC-17). */
export const STUDIO_FIRST_PAGE_CACHE = 'studio:first';

const plain = (q: StudioQuery) =>
  !q.category && (q.rooms?.length ?? 0) === 0 && (q.styles?.length ?? 0) === 0;

/** The first page; the unfiltered one is cached and read back offline. */
export async function loadStudioFirstPage(
  query: StudioQuery = {},
  now = Date.now(),
): Promise<Cached<StudioDesignList>> {
  try {
    const value = await studioApi.list(query);
    if (plain(query)) writeCache(STUDIO_FIRST_PAGE_CACHE, value, new Date(now));
    return { value, loadedAt: new Date(now).toISOString(), fromCache: false };
  } catch (err) {
    if (err instanceof NetworkError && plain(query)) {
      const copy = await readCache(STUDIO_FIRST_PAGE_CACHE, StudioDesignList, now);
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
