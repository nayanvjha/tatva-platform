import type { Metadata } from 'next';
import Link from 'next/link';
import { WEB_PRODUCTS_COPY as C } from '@/components/products/copy';
import { PRODUCTS_PATH, PRODUCTS_SEARCH_PATH } from '@/components/products/paths';
import {
  ProductFiltersPanel,
  ProductResults,
  ProductSearchForm,
} from '@/components/products/ProductList';
import { ProductsOff } from '@/components/products/ProductsOff';
import styles from '@/components/products/products.module.css';
import { filtersFrom, productsOn, readBrowse } from '@/lib/web-products';

export const metadata: Metadata = {
  title: 'Search products | Tatva',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/**
 * EC-P-03 web product search (EC-006): words, then the same filters as a category. Search by photo
 * is not set up (D-VD-01, D-VD-02) and the page says so; nothing pretends to match a photo.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const on = await productsOn();
  if (!on.catalogue) return <ProductsOff />;
  const filters = filtersFrom(await searchParams);
  if (!on.search) delete filters.q;
  const res = await readBrowse(filters);
  return (
    <article className={styles.page}>
      <Link href={PRODUCTS_PATH}>{C.back}</Link>
      <header className={styles.header}>
        <h1 className="t-title-1">{filters.q ? `“${filters.q}”` : C.searchLabel}</h1>
        <ProductSearchForm q={filters.q} on={on.search} />
        <p className={styles.help}>{C.photoSearch}</p>
      </header>
      {res.kind !== 'ok' ? (
        <p role="status">{C.failed}</p>
      ) : (
        <>
          <ProductFiltersPanel
            base={PRODUCTS_SEARCH_PATH}
            filters={filters}
            result={res.data}
            searching={filters.q !== undefined}
          />
          <ProductResults
            base={PRODUCTS_SEARCH_PATH}
            filters={filters}
            result={res.data}
            emptyText={filters.q ? C.empty : C.emptyCatalogue}
          />
        </>
      )}
    </article>
  );
}
