import { CanvasFeedList, type Idea, type StudioDesign } from '@tatva/contracts';
import { api, NetworkError } from './api';
import type { Cached } from './boards';
import { ideasPath, unfiltered, type IdeaQuery } from './ideas';
import { readCache, writeCache } from './offline-cache';

/**
 * The one Canvas feed (TC-2, D-TC-09 to D-TC-11): `GET /canvas/feed` returns the Ideas feed in
 * its own order, with a published Studio design in place of its photo. The app reads it while
 * `features.studio` is on; otherwise C-01 keeps `GET /ideas` exactly as before. The plain first
 * page is kept for offline reading under its own key (D-TC-17).
 */

export const CANVAS_FIRST_PAGE_CACHE = 'canvas:first';

const enc = encodeURIComponent;

/** The one-feed query: the Ideas feed's slugs and enums, plus a Studio category slug. */
export function canvasPath(
  query: IdeaQuery = {},
  studioCategory?: string | null,
  cursor?: string | null,
  limit = 20,
): string {
  const ideas = ideasPath(query, null, limit).slice('/ideas?'.length);
  const parts = [ideas];
  if (studioCategory) parts.push(`studio_category=${enc(studioCategory)}`);
  if (cursor) parts.push(`cursor=${enc(cursor)}`);
  return `/canvas/feed?${parts.join('&')}`;
}

export const canvasApi = {
  list: (query: IdeaQuery = {}, studioCategory?: string | null, cursor?: string | null) =>
    api.request(canvasPath(query, studioCategory, cursor), {
      schema: CanvasFeedList,
      screenId: 'C-01',
    }),
};

/** The first page; the plain feed (no filters, no Studio category) is cached for offline. */
export async function loadCanvasFirstPage(
  query: IdeaQuery = {},
  studioCategory: string | null = null,
  now = Date.now(),
): Promise<Cached<CanvasFeedList>> {
  const plain = unfiltered(query) && !studioCategory;
  try {
    const value = await canvasApi.list(query, studioCategory);
    if (plain) writeCache(CANVAS_FIRST_PAGE_CACHE, value, new Date(now));
    return { value, loadedAt: new Date(now).toISOString(), fromCache: false };
  } catch (err) {
    if (err instanceof NetworkError && plain) {
      const copy = await readCache(CANVAS_FIRST_PAGE_CACHE, CanvasFeedList, now);
      if (copy) return { value: copy.value, loadedAt: copy.savedAt, fromCache: true };
    }
    throw err;
  }
}

/**
 * A page as the grid keeps it: the photos in order (a design stands on its own photo, so the
 * existing de-duplication by photo id still means "no photo twice"), and the designs by photo id.
 */
export function splitCanvasPage(page: CanvasFeedList): {
  ideas: Idea[];
  designs: Map<string, StudioDesign>;
} {
  const designs = new Map<string, StudioDesign>();
  const ideas = page.data.map((item) => {
    if (item.kind === 'idea') return item.idea;
    designs.set(item.design.idea.id, item.design);
    return item.design.idea;
  });
  return { ideas, designs };
}
