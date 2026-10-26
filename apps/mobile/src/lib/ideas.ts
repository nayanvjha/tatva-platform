import {
  IdeaDetail,
  IdeaList,
  PortfolioIdeasTags,
  StyleList,
  type Idea,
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
}

export const IDEAS_FIRST_PAGE_CACHE = 'ideas:first';

/** The query string for a filter set and an optional cursor (enums and slugs only, never text). */
export function ideasPath(query: IdeaQuery = {}, cursor?: string | null, limit = 20): string {
  const parts = [`limit=${limit}`];
  for (const r of query.rooms ?? []) parts.push(`room=${enc(r)}`);
  for (const s of query.styles ?? []) parts.push(`style=${enc(s)}`);
  if (cursor) parts.push(`cursor=${enc(cursor)}`);
  return `/ideas?${parts.join('&')}`;
}

export const ideasApi = {
  list: (query: IdeaQuery = {}, cursor?: string | null) =>
    api.request(ideasPath(query, cursor), { schema: IdeaList, screenId: 'C-01' }),
  detail: (id: string) =>
    api.request(`/ideas/${enc(id)}`, { schema: IdeaDetail, screenId: 'C-02' }),
  styles: () => api.request('/taxonomy/styles', { schema: StyleList }),
  tags: (projectId: string) =>
    api.request(`/professionals/me/portfolio-projects/${enc(projectId)}/ideas-tags`, {
      schema: PortfolioIdeasTags,
      screenId: 'P-14',
    }),
};

const unfiltered = (q: IdeaQuery) => (q.rooms?.length ?? 0) === 0 && (q.styles?.length ?? 0) === 0;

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
