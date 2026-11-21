import { CATALOGUE_CATEGORY_LABEL, CatalogueCategory } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WEB_PRODUCTS_COPY as C } from '@/components/products/copy';
import { categoryPath, PRODUCTS_PATH } from '@/components/products/paths';
import {
  ProductFiltersPanel,
  ProductResults,
  ProductSearchForm,
} from '@/components/products/ProductList';
import { ProductsOff } from '@/components/products/ProductsOff';
import styles from '@/components/products/products.module.css';
import { filtersFrom, productsOn, readBrowse } from '@/lib/web-products';

export const metadata: Metadata = {
  title: 'Products | Tatva',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/** EC-P-02 web category list with filters and sort (EC-006). Text search stays on its own page. */
export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ category: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const on = await productsOn();
  if (!on.catalogue) return <ProductsOff />;
  const parsed = CatalogueCategory.safeParse((await params).category);
  if (!parsed.success) notFound();
  const category = parsed.data;
  const { q: _ignored, ...filters } = filtersFrom(await searchParams);
  const base = categoryPath(category);
  const res = await readBrowse({ ...filters, category });
  return (
    <article className={styles.page}>
      <Link href={PRODUCTS_PATH}>{C.back}</Link>
      <header className={styles.header}>
        <h1 className="t-title-1">{CATALOGUE_CATEGORY_LABEL[category]}</h1>
        <ProductSearchForm on={on.search} />
      </header>
      {res.kind !== 'ok' ? (
        <p role="status">{C.failed}</p>
      ) : (
        <>
          <ProductFiltersPanel base={base} filters={filters} result={res.data} searching={false} />
          <ProductResults
            base={base}
            filters={filters}
            result={res.data}
            emptyText={C.emptyCategory}
          />
        </>
      )}
    </article>
  );
}
