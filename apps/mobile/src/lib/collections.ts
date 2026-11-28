import {
  CollectionItemDetail,
  CollectionItemsResponse,
  CollectionListResponse,
  CollectionsHome,
  TaxonomyNodeTree,
  type CollectionItemCard,
  type CollectionItemsQuery,
  type TaxonomyKind,
} from '@tatva/contracts';
import { api } from './api';
import { featureState, type Features } from './features';
import { readCache, writeCache } from './offline-cache';
import { publicUrl } from './share';

/**
 * G-08: Collections on the phone, on G-05's public reads and G-07's save route. Same data, labels
 * and absent-when-empty rules as the web. Paths mirror the web (`tatva://collections/...`,
 * `tatva://designs/{id}`), so a shared web address and an app link name the same screen.
 */
export const FAMILY_TITLES: Record<TaxonomyKind, string> = {
  rooms: 'Rooms',
  modular: 'Modular spaces',
  surfaces: 'Surfaces',
  homes: 'Homes',
  styles: 'Styles',
  colours: 'Colours',
  materials: 'Materials',
  budget: 'Budget',
  guides: 'Ideas and guides',
};

/** Both switches: the app's own and the public data's (G-05). Not the Boards flag `collections`. */
export function collectionsAppOn(f: Features): boolean {
  return (
    featureState(f, 'design_collections_app') === 'on' &&
    featureState(f, 'design_collections') === 'on'
  );
}

export type Filters = Omit<CollectionItemsQuery, 'cursor' | 'limit' | 'page'>;

/** The filters as a query string (stable order), plus the cursor. */
export function toQuery(f: Filters, cursor?: string | null, limit = 24): string {
  const p = new URLSearchParams();
  for (const k of [
    'node',
    'style',
    'colour',
    'material',
    'room_size',
    'bhk',
    'home_type',
    'real_projects_only',
    'hide_ai',
    'sort',
  ] as const) {
    const v = f[k];
    if (Array.isArray(v)) for (const x of [...v].sort()) p.append(k, x);
    else if (v !== undefined && v !== false) p.set(k, String(v));
  }
  if (cursor) p.set('cursor', cursor);
  p.set('limit', String(limit));
  return p.toString();
}

/** Filters back from a query string (deep links): unknown keys and bad values are dropped. */
export function fromQuery(q: string): Filters {
  const p = new URLSearchParams(q);
  const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  const list = (k: string) => [...new Set(p.getAll(k).filter((x) => slug.test(x)))].sort();
  const f: Filters = {};
  const node = p.get('node');
  if (node && slug.test(node)) f.node = node;
  for (const k of ['style', 'colour', 'material'] as const) {
    const v = list(k);
    if (v.length) f[k] = v;
  }
  const rs = p.get('room_size');
  if (rs === 'small' || rs === 'medium' || rs === 'large') f.room_size = rs;
  if (p.get('real_projects_only') === 'true') f.real_projects_only = true;
  if (p.get('hide_ai') === 'true') f.hide_ai = true;
  const sort = p.get('sort');
  if (sort === 'newest' || sort === 'most_saved') f.sort = sort;
  return f;
}

/** How many filters are set, for the "Filters (2)" button and the empty state. */
export const filterCount = (f: Filters) =>
  (f.node ? 1 : 0) +
  (f.style?.length ?? 0) +
  (f.colour?.length ?? 0) +
  (f.material?.length ?? 0) +
  (f.room_size ? 1 : 0) +
  (f.real_projects_only ? 1 : 0) +
  (f.hide_ai ? 1 : 0);

/** The removable chips under the title: one per active filter value. */
export function activeChips(f: Filters): { key: keyof Filters; value: string; label: string }[] {
  const out: { key: keyof Filters; value: string; label: string }[] = [];
  if (f.node) out.push({ key: 'node', value: f.node, label: f.node.replace(/-/g, ' ') });
  for (const k of ['style', 'colour', 'material'] as const)
    for (const v of f[k] ?? []) out.push({ key: k, value: v, label: v.replace(/-/g, ' ') });
  if (f.room_size)
    out.push({ key: 'room_size', value: f.room_size, label: `${f.room_size} rooms` });
  if (f.real_projects_only)
    out.push({ key: 'real_projects_only', value: 'true', label: 'Real projects only' });
  if (f.hide_ai) out.push({ key: 'hide_ai', value: 'true', label: 'No Tatva AI images' });
  return out;
}

export function removeChip(f: Filters, key: keyof Filters, value: string): Filters {
  const next = { ...f };
  const v = next[key];
  if (Array.isArray(v)) {
    const left = v.filter((x) => x !== value);
    if (left.length) (next as Record<string, unknown>)[key] = left;
    else delete next[key];
  } else delete next[key];
  return next;
}

/** A public image of a file through the web's stable image route; the thumb first on phones. */
export function imageUri(fileId: string, variant: 'thumb' | 'display' = 'thumb'): string | null {
  return publicUrl(`/images/${fileId}/${variant}`);
}

/** The phone's deep-link paths, the same as the web's. */
export const designHref = (id: string) => `/designs/${id}` as const;
export const webDesignPath = (c: Pick<CollectionItemCard, 'id' | 'slug'>) =>
  `/designs/${c.id}/${c.slug}`;

/** The spoken name of a tile: title, source label, and "Made with Tatva AI" when true. */
export function tileLabel(c: CollectionItemCard): string {
  const source = c.made_with_ai ? 'Made with Tatva AI' : (c.credit ?? '');
  return [c.title, source, ...c.chips].filter(Boolean).join(', ');
}

/** What a board saves for this card, or null when it cannot be saved (AI concepts). */
export function saveTarget(c: CollectionItemCard) {
  if (c.source === 'ai_concept') return null;
  if (c.source === 'professional' && c.portfolio_image_id)
    return { portfolioImageId: c.portfolio_image_id, roomType: null, title: c.title };
  if (c.source === 'library')
    return { libraryDesignId: c.design_id, roomType: null, title: c.title };
  return null;
}

// ---- reads ---------------------------------------------------------------------------------

export const loadHome = () => api.request('/collections/home', { schema: CollectionsHome });
export const loadTree = () => api.request('/taxonomy/nodes', { schema: TaxonomyNodeTree });
export const loadItem = (id: string) =>
  api.request(`/collections/items/${id}`, { schema: CollectionItemDetail });

export async function collectionFor(path: string) {
  const r = await api.request(
    `/collections?node=${encodeURIComponent(path)}&kind=taxonomy&limit=1`,
    {
      schema: CollectionListResponse,
    },
  );
  return r.data[0] ?? null;
}

export async function namedCollection(slug: string) {
  for (const kind of ['editorial', 'seasonal'] as const) {
    const r = await api.request(`/collections?kind=${kind}&limit=48`, {
      schema: CollectionListResponse,
    });
    const hit = r.data.find((c) => c.slug === slug);
    if (hit) return hit;
  }
  return null;
}

const cacheKey = (slug: string, f: Filters) => `collections:${slug}:${toQuery(f)}`;

/**
 * One page of a collection's items. The first page of each opened listing is kept for 24 hours
 * (`offline-cache.ts`) and shown offline with the banner; later pages are never cached.
 */
export async function loadItems(
  slug: string,
  f: Filters,
  cursor: string | null,
): Promise<{ page: CollectionItemsResponse; offline: boolean }> {
  try {
    const page = await api.request(
      `/collections/${encodeURIComponent(slug)}/items?${toQuery(f, cursor)}`,
      {
        schema: CollectionItemsResponse,
      },
    );
    if (!cursor) writeCache(cacheKey(slug, f), page);
    return { page, offline: false };
  } catch (err) {
    if (!cursor) {
      const cached = await readCache(cacheKey(slug, f), CollectionItemsResponse);
      if (cached) return { page: cached.value, offline: true };
    }
    throw err;
  }
}
