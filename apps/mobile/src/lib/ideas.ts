import {
  hasDigitRun,
  IdeaDetail,
  IdeaList,
  IdeasSearchResult,
  normaliseSearchText,
  PortfolioIdeasTags,
  RecentIdeas,
  RelatedIdeas,
  StyleList,
  TrendingIdeas,
  type Chip,
  type InspirationBudgetBand,
  type InspirationHomeType,
  type InspirationRoomSize,
  type Idea,
  type IdeasSearchFilters,
  type RoomType,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { PixelRatio } from 'react-native';
import { z } from 'zod';
import { api, NetworkError } from './api';
import type { Cached } from './boards';
import { readCache, writeCache } from './offline-cache';

/** A 204 answer (as `lib/auth` NoContent; kept local so this file does not pull auth in). */
const NoContent = z.undefined();

/**
 * The app's Ideas data layer (MB-4 T09): the feed with its signed cursor, one idea, the active
 * styles and the professional's tagging state. The first page of the unfiltered feed is cached for
 * offline reading (prompt 05 section 7). With `features.canvas` off the API answers 404.
 */

const enc = encodeURIComponent;

export interface IdeaQuery {
  rooms?: readonly RoomType[];
  styles?: readonly string[];
  /** C-03 filter sheet without text: the trade (category slug), up to 5 areas, pairs only. */
  category?: string;
  localities?: readonly string[];
  pairsOnly?: boolean;
  /** MB-7: ask for the homeowner's saved preferences as a soft filter (`prefs=1`). */
  prefs?: boolean;
  /** TC-6a (D-TC-94): the chosen interests too (`prefs=2`, ST-05); wins over `prefs`. */
  interests?: boolean;
  /** EC-007 tag filters: only tagged projects match, never a guess. */
  homeType?: InspirationHomeType;
  budget?: InspirationBudgetBand;
  roomSize?: InspirationRoomSize;
}

export const IDEAS_FIRST_PAGE_CACHE = 'ideas:first';

/** The query string for a filter set and an optional cursor (enums and slugs only, never text). */
export function ideasPath(query: IdeaQuery = {}, cursor?: string | null, limit = 20): string {
  const parts = [`limit=${limit}`];
  for (const r of query.rooms ?? []) parts.push(`room=${enc(r)}`);
  for (const s of query.styles ?? []) parts.push(`style=${enc(s)}`);
  if (query.category) parts.push(`category=${enc(query.category)}`);
  for (const l of query.localities ?? []) parts.push(`locality=${enc(l)}`);
  if (query.pairsOnly) parts.push('pairs_only=true');
  if (query.homeType) parts.push(`home_type=${enc(query.homeType)}`);
  if (query.budget) parts.push(`budget=${enc(query.budget)}`);
  if (query.roomSize) parts.push(`room_size=${enc(query.roomSize)}`);
  if (query.interests) parts.push('prefs=2');
  else if (query.prefs) parts.push('prefs=1');
  if (cursor) parts.push(`cursor=${enc(cursor)}`);
  return `/ideas?${parts.join('&')}`;
}

export const ideasApi = {
  list: (query: IdeaQuery = {}, cursor?: string | null, limit?: number) =>
    api.request(ideasPath(query, cursor, limit), { schema: IdeaList, screenId: 'C-01' }),
  detail: (id: string) =>
    api.request(`/ideas/${enc(id)}`, { schema: IdeaDetail, screenId: 'C-02' }),
  styles: () => api.request('/taxonomy/styles', { schema: StyleList }),
  /** C-03: the text travels only in the POST body (MVP-D-077); later pages send the cursor back. */
  search: (q: string, filters: IdeasSearchFilters = {}, cursor?: string | null, limit = 20) =>
    api.request('/ideas/search', {
      method: 'POST',
      body: { q, filters, limit, ...(cursor ? { cursor } : {}) },
      schema: IdeasSearchResult,
      screenId: 'C-03',
    }),
  related: (id: string) =>
    api.request(`/ideas/${enc(id)}/related`, { schema: RelatedIdeas, screenId: 'C-02' }),
  /** EC-007: the member's own recently viewed Ideas, and clearing them. */
  recentlyViewed: () =>
    api.request('/ideas/recently-viewed', { schema: RecentIdeas, screenId: 'C-01' }),
  clearRecentlyViewed: () =>
    api.request('/ideas/recently-viewed', { method: 'DELETE', schema: NoContent }),
  /** EC-007: Trending; empty until enough different people reached an idea. */
  trending: () => api.request('/ideas/trending', { schema: TrendingIdeas, screenId: 'C-01' }),
  tags: (projectId: string) =>
    api.request(`/professionals/me/portfolio-projects/${enc(projectId)}/ideas-tags`, {
      schema: PortfolioIdeasTags,
      screenId: 'P-14',
    }),
};

/** Only the plain feed is cached for offline (a preference-filtered page is not, D-MB7-07). */
export const unfiltered = (q: IdeaQuery) =>
  (q.rooms?.length ?? 0) === 0 &&
  (q.styles?.length ?? 0) === 0 &&
  !q.category &&
  (q.localities?.length ?? 0) === 0 &&
  !q.pairsOnly &&
  !q.prefs &&
  !q.interests &&
  !q.homeType &&
  !q.budget &&
  !q.roomSize;

/** The first page; the unfiltered one is cached and read back offline. */
export async function loadFirstPage(
  query: IdeaQuery = {},
  now = Date.now(),
): Promise<Cached<IdeaList>> {
  try {
    const value = await ideasApi.list(query);
    if (unfiltered(query)) writeCache(IDEAS_FIRST_PAGE_CACHE, value, new Date(now));
    return { value, loadedAt: new Date(now).toISOString(), fromCache: false };
  } catch (err) {
    if (err instanceof NetworkError && unfiltered(query)) {
      const copy = await readCache(IDEAS_FIRST_PAGE_CACHE, IdeaList, now);
      if (copy) return { value: copy.value, loadedAt: copy.savedAt, fromCache: true };
    }
    throw err;
  }
}

/**
 * The next page is asked for about two screens before the end (prompt 05 section 7): true when
 * the distance left to scroll is under `screens` viewport heights.
 */
export function shouldPrefetch(
  offsetY: number,
  viewportHeight: number,
  contentHeight: number,
  screens = 2,
): boolean {
  return contentHeight - (offsetY + viewportHeight) < viewportHeight * screens;
}

/**
 * The tile address for the device (21/04 section 3): `w400` serves 1x and 2x tiles, `w800` serves
 * 3x and tablets; `display` when a rung has not been made yet.
 */
export function tileUri(
  image: Idea['image'],
  opts: { scale?: number; tablet?: boolean } = {},
): string {
  const scale = opts.scale ?? PixelRatio.get();
  const big = opts.tablet || scale >= 3;
  return (big ? image.w800 : image.w400) ?? image.w800 ?? image.w400 ?? image.display;
}

/** Appends a page, dropping any idea already shown (a stable keyset never repeats; belt and braces). */
export function appendPage(shown: readonly Idea[], next: readonly Idea[]): Idea[] {
  const seen = new Set(shown.map((i) => i.id));
  return [...shown, ...next.filter((i) => !seen.has(i.id))];
}

// ---------------------------------------------------------------------------------------------
// MB-5 search state for the session (prompt 06 section 9: chips persist for the session)

export interface IdeasSearchState {
  /**
   * The typed text; empty for a filters-only search from the filter sheet or a suggestion chip.
   * POST /ideas/search needs 2 to 100 characters, so C-01 reads a filters-only search with the
   * plain feed query (GET /ideas with room, style, category, locality and pairs_only).
   */
  q: string;
  filters: IdeasSearchFilters;
  chips: Chip[];
  /** The words the server could not turn into chips (from `meta.residual`). */
  residual: string;
  /** Names for the slugs in `filters` ("style:japandi" to "Japandi"), for the applied chips. */
  labels?: Record<string, string>;
}

let current: IdeasSearchState | null = null;
/** The focus page's answer for exactly this search (T-E12), until C-01 takes it. */
let firstPage: { state: IdeasSearchState; result: IdeasSearchResult } | null = null;
const listeners = new Set<(s: IdeasSearchState | null) => void>();

/** The active search, kept in memory for the session (never on disk: it can hold what people type). */
export const ideasSearchSession = {
  get: (): IdeasSearchState | null => current,
  /**
   * `first` is the answer C-03 already has for this search (A2 T-E12: one POST per submit). It
   * belongs to this very state object, so a changed search (a removed chip, new filters) never
   * reuses it.
   */
  set(next: IdeasSearchState | null, first?: IdeasSearchResult): void {
    current = next;
    firstPage = next && first ? { state: next, result: first } : null;
    for (const l of listeners) l(current);
  },
  /** The first page C-03 fetched for `state`, once; a retry or reload then asks again. */
  takeFirst(state: IdeasSearchState): IdeasSearchResult | null {
    if (!firstPage || firstPage.state !== state) return null;
    const { result } = firstPage;
    firstPage = null;
    return result;
  },
  subscribe(listener: (s: IdeasSearchState | null) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** True when the search carries no text and is read from the feed (GET /ideas), not POST. */
export function isFilterOnly(state: IdeasSearchState): boolean {
  return normaliseSearchText(state.q).length === 0;
}

/** The feed query for a set of sheet filters (enums and slugs only, as `ideasPath` sends them). */
export function feedQueryFor(filters: IdeasSearchFilters): IdeaQuery {
  return {
    rooms: filters.room ?? [],
    styles: filters.style ?? [],
    category: filters.category,
    localities: filters.locality ?? [],
    pairsOnly: filters.pairs_only ?? false,
  };
}

/** How many filter values are set: the Filters button badge and "Showing ideas with 3 filters". */
export function filterCount(filters: IdeasSearchFilters): number {
  return (
    (filters.room?.length ?? 0) +
    (filters.style?.length ?? 0) +
    (filters.category ? 1 : 0) +
    (filters.locality?.length ?? 0) +
    (filters.pairs_only ? 1 : 0)
  );
}

const KIND_LABEL: Record<Chip['kind'], string> = {
  room: 'Room',
  style: 'Style',
  trade: 'Trade',
  area: 'Area',
  material: 'Material',
  furniture: 'Furniture',
  lighting: 'Lighting',
  feature: 'Feature',
  theme: 'Theme',
  colour_family: 'Colour',
};
const PAIRS_LABEL = 'Before and after';

/** One removable chip under "Showing ideas ...": "Room: Kitchen", "Area: Sector 56". */
export interface AppliedChip {
  id: string;
  label: string;
}

/**
 * The chips a search shows on C-01 (sheet C-03 results): what the server understood from the text
 * first, then each sheet filter it did not already name. Ids are `chip:{kind}:{slug}` and
 * `filter:{kind}:{slug}` for `removeApplied`.
 */
export function appliedChips(state: IdeasSearchState): AppliedChip[] {
  const out: AppliedChip[] = state.chips.map((c) => ({
    id: `chip:${c.kind}:${c.slug}`,
    label: `${KIND_LABEL[c.kind]}: ${c.label}`,
  }));
  const named = new Set(state.chips.map((c) => `${c.kind}:${c.slug}`));
  const name = (key: string, slug: string) => state.labels?.[key] ?? slug;
  const add = (kind: 'room' | 'style' | 'trade' | 'area', slug: string, label: string) => {
    if (!named.has(`${kind}:${slug}`))
      out.push({ id: `filter:${kind}:${slug}`, label: `${KIND_LABEL[kind]}: ${label}` });
  };
  const f = state.filters;
  for (const r of f.room ?? []) add('room', r, ROOM_LABEL[r]);
  for (const st of f.style ?? []) add('style', st, name(`style:${st}`, st));
  if (f.category) add('trade', f.category, name(`trade:${f.category}`, f.category));
  for (const l of f.locality ?? []) add('area', l, name(`area:${l}`, l));
  if (f.pairs_only) out.push({ id: 'filter:pairs:true', label: PAIRS_LABEL });
  return out;
}

/** Removes one sheet filter. A filters-only search with nothing left is cleared (null). */
function withoutFilter(
  state: IdeasSearchState,
  kind: string,
  slug: string,
): IdeasSearchState | null {
  const f = { ...state.filters };
  if (kind === 'room') f.room = (f.room ?? []).filter((r) => r !== slug);
  if (kind === 'style') f.style = (f.style ?? []).filter((s) => s !== slug);
  if (kind === 'trade') delete f.category;
  if (kind === 'area') f.locality = (f.locality ?? []).filter((l) => l !== slug);
  if (kind === 'pairs') delete f.pairs_only;
  if (isFilterOnly(state) && filterCount(f) === 0) return null;
  return { ...state, filters: f };
}

/** Removes the applied chip with this id (from `appliedChips`); null means the search is cleared. */
export function removeApplied(state: IdeasSearchState, id: string): IdeasSearchState | null {
  const [source, kind, ...rest] = id.split(':');
  const slug = rest.join(':');
  if (source === 'chip') {
    const chip = state.chips.find((c) => c.kind === kind && c.slug === slug);
    return chip ? withoutChip(state, chip) : state;
  }
  return withoutFilter(state, kind ?? '', slug);
}

// ---------------------------------------------------------------------------------------------
// C-03 recent searches: at most six, newest first, in memory for the session only (never on
// disk: they hold what people type). The sheet's "kept on this phone" is the same promise.

const RECENT_MAX = 6;
let recent: string[] = [];
const recentListeners = new Set<(list: readonly string[]) => void>();
const tellRecent = () => {
  for (const l of recentListeners) l(recent);
};

export const recentSearches = {
  list: (): readonly string[] => recent,
  add(raw: string): void {
    const q = normaliseSearchText(raw);
    if (q.length === 0) return;
    recent = [q, ...recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, RECENT_MAX);
    tellRecent();
  },
  remove(q: string): void {
    recent = recent.filter((r) => r !== q);
    tellRecent();
  },
  clear(): void {
    recent = [];
    tellRecent();
  },
  subscribe(listener: (list: readonly string[]) => void): () => void {
    recentListeners.add(listener);
    return () => recentListeners.delete(listener);
  },
};

/** Why a search text cannot be sent (the API applies the same rules). */
export function searchRefusal(raw: string): 'too_short' | 'too_long' | 'digits' | null {
  const text = normaliseSearchText(raw);
  if (hasDigitRun(text)) return 'digits';
  if (text.length < 2) return 'too_short';
  if (text.length > 100) return 'too_long';
  return null;
}

/**
 * Removes one chip from a search. Rooms, styles, trade and area come out of the filters too, and the
 * text is rebuilt from the residual words plus the remaining chips' labels, so a synonym ("mandir")
 * cannot bring the removed chip back. An empty result means the search is cleared.
 */
export function withoutChip(state: IdeasSearchState, chip: Chip): IdeasSearchState | null {
  const same = (c: Chip) => c.kind === chip.kind && c.slug === chip.slug;
  const f = { ...state.filters };
  if (chip.kind === 'room') f.room = (f.room ?? []).filter((r) => r !== chip.slug);
  if (chip.kind === 'style') f.style = (f.style ?? []).filter((s) => s !== chip.slug);
  if (chip.kind === 'trade' && f.category === chip.slug) delete f.category;
  if (chip.kind === 'area') f.locality = (f.locality ?? []).filter((l) => l !== chip.slug);
  const chips = state.chips.filter((c) => !same(c));
  const q = normaliseSearchText([state.residual, ...chips.map((c) => c.label)].join(' '));
  if (q.length < 2) {
    // No text left: sheet filters that remain carry on as a filters-only search.
    return filterCount(f) > 0
      ? { q: '', filters: f, chips: [], residual: '', labels: state.labels }
      : null;
  }
  return { ...state, q, filters: f, chips };
}

/**
 * MVP-T2-4 (MVP-D-132): the maker's verified line shows only on a fresh server answer that the
 * professional is verified now. The idea read carries `professional.verified` (only ideas of a
 * professional verified now are served); the profile read then confirms it. A profile that
 * answers "not found" (verification lapsed since the idea loaded) or one read back from the
 * offline copy hides the line, so the phone never keeps a stale verified mark.
 */
export function makerVerifiedNow(
  ideaVerified: boolean | undefined,
  profileStatus: 'loading' | 'ready' | 'failed' | 'not_found',
  profileFromCache: boolean,
): boolean {
  return ideaVerified === true && profileStatus !== 'not_found' && !profileFromCache;
}
