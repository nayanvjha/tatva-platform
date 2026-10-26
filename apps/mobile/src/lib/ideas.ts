import {
  hasDigitRun,
  IdeaDetail,
  IdeaList,
  IdeasSearchResult,
  normaliseSearchText,
  PortfolioIdeasTags,
  RelatedIdeas,
  StyleList,
  type Chip,
  type Idea,
  type IdeasSearchFilters,
  type RoomType,
} from '@tatva/contracts';
import { PixelRatio } from 'react-native';
import { api, NetworkError } from './api';
import type { Cached } from './boards';
import { readCache, writeCache } from './offline-cache';

/**
 * The app's Ideas data layer (MB-4 T09): the feed with its signed cursor, one idea, the active
 * styles and the professional's tagging state. The first page of the unfiltered feed is cached for
 * offline reading (prompt 05 section 7). With `features.canvas` off the API answers 404.
 */

const enc = encodeURIComponent;

export interface IdeaQuery {
  rooms?: readonly RoomType[];
  styles?: readonly string[];
  /** MB-7: ask for the homeowner's saved preferences as a soft filter (`prefs=1`). */
  prefs?: boolean;
}

export const IDEAS_FIRST_PAGE_CACHE = 'ideas:first';

/** The query string for a filter set and an optional cursor (enums and slugs only, never text). */
export function ideasPath(query: IdeaQuery = {}, cursor?: string | null, limit = 20): string {
  const parts = [`limit=${limit}`];
  for (const r of query.rooms ?? []) parts.push(`room=${enc(r)}`);
  for (const s of query.styles ?? []) parts.push(`style=${enc(s)}`);
  if (query.prefs) parts.push('prefs=1');
  if (cursor) parts.push(`cursor=${enc(cursor)}`);
  return `/ideas?${parts.join('&')}`;
}

export const ideasApi = {
  list: (query: IdeaQuery = {}, cursor?: string | null) =>
    api.request(ideasPath(query, cursor), { schema: IdeaList, screenId: 'C-01' }),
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
  tags: (projectId: string) =>
    api.request(`/professionals/me/portfolio-projects/${enc(projectId)}/ideas-tags`, {
      schema: PortfolioIdeasTags,
      screenId: 'P-14',
    }),
};

/** Only the plain feed is cached for offline (a preference-filtered page is not, D-MB7-07). */
const unfiltered = (q: IdeaQuery) =>
  (q.rooms?.length ?? 0) === 0 && (q.styles?.length ?? 0) === 0 && !q.prefs;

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
  q: string;
  filters: IdeasSearchFilters;
  chips: Chip[];
  /** The words the server could not turn into chips (from `meta.residual`). */
  residual: string;
}

let current: IdeasSearchState | null = null;
const listeners = new Set<(s: IdeasSearchState | null) => void>();

/** The active search, kept in memory for the session (never on disk: it can hold what people type). */
export const ideasSearchSession = {
  get: (): IdeasSearchState | null => current,
  set(next: IdeasSearchState | null): void {
    current = next;
    for (const l of listeners) l(current);
  },
  subscribe(listener: (s: IdeasSearchState | null) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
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
  if (q.length < 2) return null;
  return { q, filters: f, chips, residual: state.residual };
}
