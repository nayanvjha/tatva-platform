import {
  AppFeatures,
  CatalogueBrowseQuery,
  CatalogueBrowseResult,
  CatalogueCategoryList,
  CatalogueItemPage,
  type CatalogueCategory,
} from '@tatva/contracts';
import { publicRead } from './public-api';

/**
 * EC-006 web product pages (EC-P-01 to EC-P-05) read the public API as a guest. Whether the
 * catalogue and text search are on comes from the one flags route, `GET /app/features` (EC-003),
 * so web and app agree. No page reads or shows a price (D-EC-0601).
 */
export async function productsOn(): Promise<{ catalogue: boolean; search: boolean }> {
  const res = await publicRead('/app/features', AppFeatures);
  if (res.kind !== 'ok') return { catalogue: false, search: false };
  const on = (s: string | undefined) => (s ?? 'off') !== 'off';
  return {
    catalogue: on(res.data.flags.catalogue?.state),
    search: on(res.data.flags.product_search?.state),
  };
}

/** The filters and sort a page keeps in its address. Free text only as `q`. */
export type ProductFilters = Omit<CatalogueBrowseQuery, 'page'>;

const FILTER_KEYS = [
  'q',
  'brand',
  'material',
  'colour',
  'style',
  'min_width_mm',
  'max_width_mm',
  'min_depth_mm',
  'max_depth_mm',
  'in_city',
  'verified_only',
  'sort',
] as const;

/**
 * Filters from the address. Each value is checked on its own against the API's rules, so one bad
 * value is dropped instead of breaking the page; the category comes from the path, not the query.
 */
export function filtersFrom(
  sp: Record<string, string | string[] | undefined>,
): ProductFilters & { page?: number } {
  const out: Record<string, unknown> = {};
  for (const key of [...FILTER_KEYS, 'page'] as const) {
    const raw = sp[key];
    if (typeof raw !== 'string' || raw === '') continue;
    const one = CatalogueBrowseQuery.safeParse({ [key]: raw });
    if (one.success) Object.assign(out, one.data);
  }
  // An inverted size range would answer 400: drop the upper bound instead.
  const whole = CatalogueBrowseQuery.safeParse(out);
  if (!whole.success) {
    delete out.max_width_mm;
    delete out.max_depth_mm;
  }
  return out;
}

/** The address of a list page with these filters (`/products/search` or a category page). */
export function productsHref(base: string, f: ProductFilters & { page?: number }): string {
  const p = new URLSearchParams();
  for (const key of [...FILTER_KEYS, 'page'] as const) {
    const v = f[key as keyof typeof f];
    if (v === undefined || v === false) continue;
    if (key === 'page' && v === 1) continue;
    p.set(key, String(v));
  }
  const q = p.toString();
  return q ? `${base}?${q}` : base;
}

export { categoryPath, itemPath } from '@/components/products/paths';

/** The API path for a browse read. */
export function browsePath(f: ProductFilters & { page?: number; category?: CatalogueCategory }) {
  const p = new URLSearchParams();
  if (f.category) p.set('category', f.category);
  for (const key of [...FILTER_KEYS, 'page'] as const) {
    const v = f[key as keyof typeof f];
    if (v === undefined || v === false) continue;
    p.set(key, String(v));
  }
  const q = p.toString();
  return q ? `/catalogue/browse?${q}` : '/catalogue/browse';
}

export const readCategories = () => publicRead('/catalogue/categories', CatalogueCategoryList);
export const readBrowse = (f: ProductFilters & { page?: number; category?: CatalogueCategory }) =>
  publicRead(browsePath(f), CatalogueBrowseResult);
export const readItem = (id: string) =>
  publicRead(`/catalogue/items/${encodeURIComponent(id)}`, CatalogueItemPage);
