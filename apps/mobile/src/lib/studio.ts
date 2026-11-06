import {
  LibraryDesignDetail,
  StudioCategoryList,
  StudioCategoryPage,
  StudioChipList,
  StudioFacets,
  StudioFindResult,
  StudioSuggestList,
  StudioDesignAttribution,
  StudioDesignCommunity,
  StudioDesignDetail,
  StudioDesignList,
  StudioSameMakerList,
  StudioFeedList,
  StudioSearchResult,
  StudioPreferences,
  StudioStatus,
  type ChipRef,
  type RoomType,
  type StudioFeedItem,
  type StudioFindScope,
  type StudioSearchFilters,
} from '@tatva/contracts';
import { chipKey } from '@tatva/core';
import * as Sentry from '@sentry/react-native';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { track } from './analytics';
import { api, NetworkError } from './api';
import type { Cached } from './boards';
import { errorFacts } from './error-events';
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
  /** TC-15 (D-EV-03): "Real projects only", sent as the request's own value when known. */
  realOnly?: boolean;
}

/** The feed query string: slugs and enums only, never text (MVP-D-077). */
export function studioPath(query: StudioQuery = {}, cursor?: string | null, limit = 20): string {
  const parts = [`limit=${limit}`];
  if (query.category) parts.push(`category=${enc(query.category)}`);
  for (const r of query.rooms ?? []) parts.push(`room=${enc(r)}`);
  for (const s of query.styles ?? []) parts.push(`style=${enc(s)}`);
  if (query.realOnly !== undefined) parts.push(`real_projects_only=${String(query.realOnly)}`);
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

/**
 * ST-04's route for a Studio category (D-TC-68); deep link `tatva://studio/category/{slug}`. From
 * ST-02's "See all" it carries `from=detail` (D-TC-87), an enum, never text.
 */
export function studioCategoryHref(slug: string, from?: 'detail'): string {
  return `/studio/category/${enc(slug)}${from ? `?from=${from}` : ''}`;
}

/** What ST-03 asks `POST /studio/find` (TC-4b, D-TC-60): the text stays in the body. */
export interface StudioFindAsk {
  q?: string;
  chips: readonly ChipRef[];
  category: string | null;
  scope: StudioFindScope;
  /** TC-15 (D-EV-03): "Real projects only" for this search. */
  realOnly?: boolean;
}

/** The body for `POST /studio/find`: chips as `{ kind, slug }` only, never their labels. */
export function studioFindBody(ask: StudioFindAsk, cursor?: string | null, limit = 20) {
  return {
    ...(ask.q ? { q: ask.q } : {}),
    ...(ask.chips.length > 0
      ? { chips: ask.chips.map((c) => ({ kind: c.kind, slug: c.slug })) }
      : {}),
    ...(ask.category ? { category: ask.category } : {}),
    scope: ask.scope,
    ...(ask.realOnly !== undefined && ask.scope === 'designs'
      ? { real_projects_only: ask.realOnly }
      : {}),
    limit,
    ...(cursor ? { cursor } : {}),
  };
}

/**
 * Suggest's `q` (D-TC-65): letters, combining marks, spaces and hyphens, 1 to 40 characters, so no
 * phone number can ever reach a URL. Anything else asks nothing.
 */
export const SUGGEST_TEXT = /^[\p{L}\p{M} -]{1,40}$/u;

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
  /** ST-03 (TC-4b, D-TC-60): both design kinds or people; the text only in the POST body. */
  find: (ask: StudioFindAsk, cursor?: string | null, limit = 20) =>
    api.request('/studio/find', {
      method: 'POST',
      body: studioFindBody(ask, cursor, limit),
      schema: StudioFindResult,
      screenId: 'ST-03',
    }),
  /** Suggestions from Tatva's own word lists (D-TC-65); `q` is letters only (`SUGGEST_TEXT`). */
  suggest: (q: string) =>
    api.request(`/studio/search/suggest?q=${enc(q)}`, {
      schema: StudioSuggestList,
      screenId: 'ST-03',
    }),
  /** Popular search chips (D-TC-66): chip keys and labels, never counts or text. */
  popular: () =>
    api.request('/studio/search/popular', { schema: StudioChipList, screenId: 'ST-03' }),
  /** Chips searched together with these (D-TC-67); dictionary keys in the query, never text. */
  related: (chips: readonly ChipRef[]) =>
    api.request(
      `/studio/search/related?${chips.map((c) => `chips=${enc(chipKey(c))}`).join('&')}`,
      { schema: StudioChipList, screenId: 'ST-03' },
    ),
  /** ST-04's header (D-TC-68): id, name, descriptor and rooms; 404 for an unknown category. */
  categoryPage: (slug: string) =>
    api.request(`/studio/categories/${enc(slug)}`, {
      schema: StudioCategoryPage,
      screenId: 'ST-04',
    }),
  /** ST-04's feed: the existing mixed feed with the category fixed (D-TC-68). */
  categoryFeed: (query: StudioQuery, cursor?: string | null, limit?: number) =>
    api.request(studioFeedPath(query, cursor, limit), {
      schema: StudioFeedList,
      screenId: 'ST-04',
    }),
  /** ST-02 (TC-5b, D-TC-78): what the design is, who made it, the rights line and badges. */
  attribution: (id: string) =>
    api.request(`/studio/designs/${enc(id)}/attribution`, {
      schema: StudioDesignAttribution,
      screenId: 'ST-02',
    }),
  /** ST-02 (D-TC-82): whether the viewer saved it; likes and comments are constants for now. */
  community: (id: string) =>
    api.request(`/studio/designs/${enc(id)}/community`, {
      schema: StudioDesignCommunity,
      screenId: 'ST-02',
    }),
  /** ST-02 (D-TC-86): more idea designs by the same professional (empty for a library design). */
  sameMaker: (id: string) =>
    api.request(`/studio/designs/${enc(id)}/same-maker`, {
      schema: StudioSameMakerList,
      screenId: 'ST-02',
    }),
  /** TC-15 (D-EV-03): the member's remembered "Real projects only". */
  preferences: () => api.request('/studio/preferences', { schema: StudioPreferences }),
  putPreferences: (body: StudioPreferences) =>
    api.request('/studio/preferences', { method: 'PUT', body, schema: StudioPreferences }),
  /** Material and colour facets (D-TC-69); 404 while `features.studio_facets` is off. */
  facets: (category?: string | null) =>
    api.request(`/studio/facets${category ? `?category=${enc(category)}` : ''}`, {
      schema: StudioFacets,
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
  !q.category &&
  (q.rooms?.length ?? 0) === 0 &&
  (q.styles?.length ?? 0) === 0 &&
  q.realOnly !== true;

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

// ---------------------------------------------------------------------------------------------
// ST-02's extra parts (TC-5b, TC5-PLAN section 7). Each part is read beside the detail and never
// holds it up: a part that fails is left out and noted as a breadcrumb (codes only), never shown as
// an error.
// ---------------------------------------------------------------------------------------------

/** The app's own link to a Studio design (D-TC-83): the scheme `tatva` (app.config.ts). */
export function studioAppLink(kind: 'idea' | 'library', id: string): string {
  return kind === 'library' ? `tatva://studio/library/${enc(id)}` : `tatva://studio/${enc(id)}`;
}

export type StudioDetailPart = 'attribution' | 'community' | 'same_maker' | 'project';

/** A part of ST-02 that could not load: a breadcrumb with the error code, nothing personal. */
export const studioDetailLog = {
  failed(part: StudioDetailPart, err: unknown): void {
    Sentry.addBreadcrumb({
      category: 'studio.detail',
      level: 'warning',
      message: `ST-02 ${part} not loaded`,
      data: { error_code: errorFacts(err).error_code },
    });
  },
};

/**
 * One of ST-02's parts for a design: `undefined` while loading, the answer, or `null` when it
 * failed (logged). `key` null reads nothing (the design is not ready yet).
 */
export function useStudioPart<T>(
  key: string | null,
  part: StudioDetailPart,
  load: () => Promise<T>,
): T | null | undefined {
  const [state, setState] = useState<{ key: string; value: T | null } | null>(null);
  const loader = useRef(load);
  // The latest loader, set before the read effect below runs (effects run in order).
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (!key) return;
    let active = true;
    loader.current().then(
      (value) => {
        if (active) setState({ key, value });
      },
      (err: unknown) => {
        studioDetailLog.failed(part, err);
        if (active) setState({ key, value: null });
      },
    );
    return () => {
      active = false;
    };
  }, [key, part]);
  return state && state.key === key ? state.value : undefined;
}

// ---------------------------------------------------------------------------------------------
// "Real projects only" (TC-15, D-EV-03): off by default. A signed-in member's choice is read once
// from `GET /studio/preferences` and written back on every change; a guest's lives only in memory
// and is sent with each request. ST-01 and ST-03 share it.

let realOn = false;
let realRead = false;
const realListeners = new Set<() => void>();
const emitReal = () => {
  for (const l of realListeners) l();
};

export function resetRealProjects(): void {
  realOn = false;
  realRead = false;
  emitReal();
}

export function useRealProjects(signedIn: boolean): {
  on: boolean;
  set: (on: boolean, from: 'feed' | 'search') => void;
} {
  const on = useSyncExternalStore(
    (l) => {
      realListeners.add(l);
      return () => realListeners.delete(l);
    },
    () => realOn,
  );
  useEffect(() => {
    if (!signedIn || realRead) return;
    realRead = true;
    studioApi.preferences().then(
      (p) => {
        realOn = p.real_projects_only;
        emitReal();
      },
      () => undefined,
    );
  }, [signedIn]);
  const set = (next: boolean, from: 'feed' | 'search') => {
    const before = realOn;
    realOn = next;
    emitReal();
    track('studio_real_projects_toggled', { on: next, from }, from === 'feed' ? 'ST-01' : 'ST-03');
    if (!signedIn) return;
    studioApi.putPreferences({ real_projects_only: next }).catch(() => {
      // Not remembered: the screen goes back to what the server holds.
      realOn = before;
      emitReal();
    });
  };
  return { on, set };
}
