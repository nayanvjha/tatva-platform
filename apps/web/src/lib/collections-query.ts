import type { CollectionItemsQuery, TaxonomyKind } from '@tatva/contracts';

/**
 * G-07: the pure parts of the collections pages (titles, filters from the address, query strings,
 * design paths). No server-only import, so client components (the card, "Show more") can use them;
 * `web-collections.ts` re-exports them beside its server reads.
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

export type Search = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) =>
  typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
const many = (v: string | string[] | undefined) =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The filters and sort from the address, validated; unknown values are dropped (prompt section 9). */
export function filtersFromSearch(
  sp: Search,
): Omit<CollectionItemsQuery, 'cursor' | 'limit' | 'page'> {
  const slugs = (k: string) =>
    [...new Set(many(sp[k]).filter((x) => SLUG.test(x)))].slice(0, 12).sort();
  const f: Omit<CollectionItemsQuery, 'cursor' | 'limit' | 'page'> = {};
  const node = one(sp.node);
  if (node && SLUG.test(node)) f.node = node;
  const style = slugs('style');
  if (style.length) f.style = style;
  const colour = slugs('colour');
  if (colour.length) f.colour = colour;
  const material = slugs('material');
  if (material.length) f.material = material;
  const rs = one(sp.room_size);
  if (rs === 'small' || rs === 'medium' || rs === 'large') f.room_size = rs;
  const bhk = one(sp.bhk);
  if (bhk && SLUG.test(bhk)) f.bhk = bhk;
  const ht = one(sp.home_type);
  if (ht && SLUG.test(ht)) f.home_type = ht;
  if (one(sp.real_projects_only) === 'true') f.real_projects_only = true;
  if (one(sp.hide_ai) === 'true') f.hide_ai = true;
  const sort = one(sp.sort);
  if (sort === 'newest' || sort === 'most_saved') f.sort = sort;
  return f;
}

export const isFiltered = (f: ReturnType<typeof filtersFromSearch>) => Object.keys(f).length > 0;

/** The query string for these filters (stable order), plus a page or cursor. */
export function filterQuery(
  f: ReturnType<typeof filtersFromSearch>,
  extra: { page?: number; cursor?: string; limit?: number } = {},
): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (Array.isArray(v)) for (const x of v) p.append(k, x);
    else if (v !== undefined) p.set(k, String(v));
  }
  if (extra.page) p.set('page', String(extra.page));
  if (extra.cursor) p.set('cursor', extra.cursor);
  if (extra.limit) p.set('limit', String(extra.limit));
  return p.toString();
}

export function pageFrom(sp: Search): number {
  const n = Number(one(sp.page) ?? '1');
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 1;
}

export const designPath = (id: string, slug: string) => `/designs/${id}/${slug}`;
