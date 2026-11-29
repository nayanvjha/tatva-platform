import { CatalogueFinishList, CatalogueProductList, type CatalogueProduct } from '@tatva/contracts';
import {
  CODE_FINISHES,
  catalogueEntries,
  finishesFromCatalogue,
  type CatalogueFurnitureEntry,
  type FinishInfo,
} from '@tatva/design';
import { memberFetch } from './member-api';

/**
 * DS-034 run by BF-092: the Plan Studio's catalogue client. It reads only verified products
 * (`verified=true`), parses with the DS-032 contracts, and never sees a price (the API sends
 * none before SD-12). The answer is one of:
 * - `ready`: at least one verified product;
 * - `none`: the catalogue is off (404) or holds no verified product;
 * - `error`: the read failed (the generic pieces still work).
 * One read per page load (a module cache; at most five pages of 24), so every picker and the
 * words path see the same list.
 */
export type RealProducts =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'error' }
  | { state: 'ready'; products: CatalogueProduct[]; entries: CatalogueFurnitureEntry[] };

export const REAL_PRODUCTS_COPY = {
  section: 'Real products',
  generic: 'Generic pieces',
  none: 'No real products yet. Generic pieces are shown instead.',
  error: 'Real products could not be loaded. Generic pieces still work.',
  loading: 'Loading real products',
  confirmed: 'Size confirmed by the maker',
  badge: 'Verified product',
  category: 'Kind of piece',
  anyCategory: 'All kinds',
  size: 'Size',
  anySize: 'Any size',
  fits: 'Fits this room',
  noMatch: 'No real product matches. Choose another kind or size.',
  furnishReal: 'Use real products where you can',
  furnishGeneric: 'Use generic pieces only',
  furnishLegend: 'When Tatva furnishes a room',
} as const;

const MAX_PAGES = 5;
let cache: Promise<RealProducts> | null = null;

export async function readRealProducts(
  fetcher: typeof fetch | undefined = typeof fetch === 'undefined'
    ? undefined
    : fetch.bind(globalThis),
): Promise<RealProducts> {
  const products: CatalogueProduct[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await memberFetch(
      `/catalogue/products?verified=true&page=${page}`,
      CatalogueProductList,
      {},
      fetcher as typeof fetch,
    );
    if (!res.ok) {
      if (res.status === 404) return { state: 'none' };
      return products.length ? ready(products) : { state: 'error' };
    }
    products.push(...res.data.data);
    if (products.length >= res.data.total || res.data.data.length === 0) break;
  }
  return products.length ? ready(products) : { state: 'none' };
}

function ready(products: CatalogueProduct[]): RealProducts {
  const entries = catalogueEntries(products).filter((e) => e.verified);
  return entries.length ? { state: 'ready', products, entries } : { state: 'none' };
}

/** The cached read for this page load. */
export function loadRealProducts(fetcher?: typeof fetch): Promise<RealProducts> {
  cache ??= readRealProducts(fetcher).catch(() => ({ state: 'error' }) as const);
  return cache;
}

/** Tests: forget the cached read. */
export function resetRealProducts(): void {
  cache = null;
  finishCache = null;
}

let finishCache: Promise<readonly FinishInfo[]> | null = null;

/**
 * Scenario 2 W0.06 (AS-3): the plan's finishes from `catalogue_finishes` (`GET /catalogue/finishes`),
 * by slug. Any failure, or the catalogue being off (404), gives the code list (CODE_FINISHES), so
 * the picker never empties; while the seed equals the code list nothing on screen changes.
 */
export async function readCatalogueFinishes(
  fetcher: typeof fetch | undefined = typeof fetch === 'undefined'
    ? undefined
    : fetch.bind(globalThis),
): Promise<readonly FinishInfo[]> {
  const res = await memberFetch(
    '/catalogue/finishes',
    CatalogueFinishList,
    {},
    fetcher as typeof fetch,
  );
  if (!res.ok || res.data.data.length === 0) return CODE_FINISHES;
  return finishesFromCatalogue(res.data.data);
}

/** The cached finishes read for this page load. */
export function loadCatalogueFinishes(fetcher?: typeof fetch): Promise<readonly FinishInfo[]> {
  finishCache ??= readCatalogueFinishes(fetcher).catch(() => CODE_FINISHES);
  return finishCache;
}
