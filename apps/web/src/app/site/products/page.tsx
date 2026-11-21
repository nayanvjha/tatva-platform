import { CATALOGUE_CATEGORY_LABEL, CATALOGUE_ROOM_SHORTCUTS } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { WEB_PRODUCTS_COPY as C } from '@/components/products/copy';
import { categoryPath } from '@/components/products/paths';
import { ProductSearchForm } from '@/components/products/ProductList';
import { ProductsOff } from '@/components/products/ProductsOff';
import { RecentlyViewed } from '@/components/products/RecentlyViewed';
import styles from '@/components/products/products.module.css';
import { productsOn, readCategories } from '@/lib/web-products';

/** Not indexed until the founder signs off production (as the web Ideas pages). */
export const metadata: Metadata = {
  title: 'Products | Tatva',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

/**
 * EC-P-01 web products home (EC-006): search, categories with counts, room shortcuts and this
 * browser's recently viewed products. Only approved products with a written permission on file
 * are counted; no prices (D-EC-0601).
 */
export default async function ProductsHome() {
  const on = await productsOn();
  if (!on.catalogue) return <ProductsOff />;
  const res = await readCategories();
  const counts = new Map(
    res.kind === 'ok' ? res.data.categories.map((c) => [c.category, c.count]) : [],
  );
  return (
    <article className={styles.page}>
      <header className={styles.header}>
        <h1 className="t-display">{C.title}</h1>
        <p className={styles.lede}>{C.lede}</p>
        <ProductSearchForm on={res.kind === 'ok' ? res.data.text_search : on.search} />
        <p className={styles.help}>{C.photoSearch}</p>
      </header>
      {res.kind !== 'ok' ? (
        <p role="status">{C.failed}</p>
      ) : (
        <>
          {res.data.total === 0 ? (
            <p role="status" className={styles.empty}>
              {C.emptyCatalogue}
            </p>
          ) : null}
          <RecentlyViewed />
          <section aria-labelledby="categories" className={styles.section}>
            <h2 id="categories" className="t-title-2">
              {C.categories}
            </h2>
            <ul className={styles.tiles}>
              {res.data.categories.map((c) => (
                <li key={c.category}>
                  <Link
                    href={categoryPath(c.category)}
                    className={c.count === 0 ? `${styles.tile} ${styles.tileEmpty}` : styles.tile}
                  >
                    <span>{c.label}</span>
                    <span className={styles.meta}>{C.results(c.count)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="rooms" className={styles.section}>
            <h2 id="rooms" className="t-title-2">
              {C.rooms}
            </h2>
            <ul className={styles.tiles}>
              {CATALOGUE_ROOM_SHORTCUTS.map((r) => (
                <li key={r.id} className={styles.tile}>
                  <span>{r.label}</span>
                  <span className={styles.meta}>
                    {r.categories.map((c, i) => (
                      <span key={c}>
                        {i > 0 ? ', ' : null}
                        <Link href={categoryPath(c)}>
                          {CATALOGUE_CATEGORY_LABEL[c]} ({counts.get(c) ?? 0})
                        </Link>
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </article>
  );
}
