import { CatalogueSupplierPage } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WEB_PRODUCTS_COPY as P } from '@/components/products/copy';
import { PRODUCTS_PATH } from '@/components/products/paths';
import { ProductGrid, shortDay } from '@/components/products/ProductCard';
import { ProductsOff } from '@/components/products/ProductsOff';
import styles from '@/components/products/products.module.css';
import { ASK_COPY as A } from '@/components/supplier/copy';
import { publicRead } from '@/lib/public-api';
import { productsOn } from '@/lib/web-products';

export const metadata: Metadata = {
  title: 'Supplier | Tatva',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

const cityName = (slug: string) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/**
 * EC-P-07 supplier page (EC-017, D-EC-1708): an active supplier's published profile, the brands
 * it carries and its listed products. No contact details (D-EC-0406), no reviews or ratings
 * (D-EC-10), no prices (D-EC-0601). The supplier's own website shows only when staff recorded it
 * from the written permission (D-EC-1706).
 */
export default async function SupplierPage({ params }: { params: Promise<{ slug: string }> }) {
  const on = await productsOn();
  if (!on.catalogue) return <ProductsOff />;
  const { slug } = await params;
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug)) notFound();
  const res = await publicRead(`/catalogue/suppliers/${slug}`, CatalogueSupplierPage);
  if (res.kind === 'gone') notFound();
  if (res.kind !== 'ok')
    return (
      <article className={styles.page}>
        <Link href={PRODUCTS_PATH}>{P.back}</Link>
        <p role="status">{P.failed}</p>
      </article>
    );
  const s = res.data;
  return (
    <article className={styles.page}>
      <nav aria-label="Breadcrumb" className={styles.meta}>
        <Link href={PRODUCTS_PATH}>{P.title}</Link>
      </nav>
      <header className={styles.header}>
        <p className={styles.meta}>{A.supplierLabel}</p>
        <h1 className="t-title-1">{s.name}</h1>
        <p className={styles.lede}>
          {s.city ? cityName(s.city) : null}
          {s.city && s.verified_on ? '. ' : null}
          {s.verified_on ? P.supplierVerified(shortDay(s.verified_on)) : null}
        </p>
        {s.about ? <p>{s.about}</p> : null}
      </header>
      <dl className={styles.factList}>
        {s.service_areas.length ? (
          <div>
            <dt>Cities served</dt>
            <dd>{s.service_areas.map(cityName).join(', ')}</dd>
          </div>
        ) : null}
        {s.delivery_notes ? (
          <div>
            <dt>Delivery</dt>
            <dd>{s.delivery_notes}</dd>
          </div>
        ) : null}
        {s.brands.length ? (
          <div>
            <dt>Brands</dt>
            <dd>{s.brands.join(', ')}</dd>
          </div>
        ) : null}
        {s.public_url ? (
          <div>
            <dt>{A.visit}</dt>
            <dd>
              <a href={s.public_url} rel="noopener noreferrer nofollow" target="_blank">
                {s.public_url.replace(/^https:\/\//, '')}
              </a>{' '}
              <span className={styles.meta}>{A.visitHelp}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      <section aria-labelledby="supplier-products" className={styles.section}>
        <h2 id="supplier-products" className="t-title-2">
          {P.results(s.product_total)}
        </h2>
        <p className={styles.help}>{P.price}.</p>
        {s.products.length ? (
          <ProductGrid cards={s.products} />
        ) : (
          <p className={styles.meta}>{P.emptyCatalogue}</p>
        )}
        {s.takes_enquiries ? (
          <p className={styles.help}>Open a product to ask {s.name} about it.</p>
        ) : null}
      </section>
    </article>
  );
}
