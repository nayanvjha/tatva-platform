import {
  CATALOGUE_CATEGORY_LABEL,
  type CatalogueAvailability,
  type CatalogueItemPage,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { WEB_PRODUCTS_COPY as C } from '@/components/products/copy';
import { categoryPath, PRODUCTS_PATH } from '@/components/products/paths';
import {
  dimensionText,
  PriceLine,
  ProductGrid,
  ProductImage,
  shortDay,
  tagWords,
} from '@/components/products/ProductCard';
import { ProductsOff } from '@/components/products/ProductsOff';
import { RememberViewed } from '@/components/products/RecentlyViewed';
import styles from '@/components/products/products.module.css';
import { AskSupplier } from '@/components/supplier/AskSupplier';
import { ASK_COPY } from '@/components/supplier/copy';
import { supplierPagePath } from '@/components/supplier/paths';
import { DataStateLabel } from '@/components/ui/DataStateLabel';
import { PROVENANCE_LABEL } from '@/lib/catalogue-model';
import { productsOn, readItem } from '@/lib/web-products';

export const metadata: Metadata = {
  title: 'Product | Tatva',
  robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

const AVAILABILITY_LABEL: Record<CatalogueAvailability['status'], string> = {
  available: 'Available',
  made_to_order: 'Made to order',
  not_available: 'Not available',
};

const cityName = (slug: string) =>
  slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

function sizeOf(v: CatalogueItemPage['variants'][number]) {
  return dimensionText({
    min_width_mm: v.width_mm,
    max_width_mm: v.width_mm,
    min_depth_mm: v.depth_mm,
    max_depth_mm: v.depth_mm,
    min_height_mm: v.height_mm,
    max_height_mm: v.height_mm,
  });
}

/**
 * EC-P-04 and EC-P-05 web product page (EC-006): gallery with credits, each size with where it
 * came from, availability by city with its date and source, the supplier's public details, and
 * the Similar and Goes well with rails. No price (D-EC-0601), no cart (D-EC-12). EC-017 adds the
 * supplier's page on Tatva, "Ask the supplier" when the supplier can take questions (D-EC-1707), and
 * "Visit supplier's page" only when staff recorded the address from the written permission
 * (D-EC-1706).
 */
export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const on = await productsOn();
  if (!on.catalogue) return <ProductsOff />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const res = await readItem(id);
  if (res.kind === 'gone') notFound();
  if (res.kind !== 'ok')
    return (
      <article className={styles.page}>
        <Link href={PRODUCTS_PATH}>{C.back}</Link>
        <p role="status">{C.failed}</p>
      </article>
    );
  const p = res.data;
  const c = p.card;
  const tags = tagWords(c);
  const label = (vid: string) => p.variants.find((v) => v.id === vid)?.label ?? '';
  return (
    <article className={styles.page}>
      <RememberViewed id={c.id} name={c.name} brand={c.brand} />
      <nav aria-label="Breadcrumb" className={styles.meta}>
        <Link href={PRODUCTS_PATH}>{C.title}</Link> ·{' '}
        <Link href={categoryPath(c.category)}>{CATALOGUE_CATEGORY_LABEL[c.category]}</Link>
      </nav>
      <div className={styles.detail}>
        <section aria-label={C.gallery}>
          {p.gallery.length === 0 ? (
            <ProductImage img={null} size="large" />
          ) : (
            <ul className={styles.gallery}>
              {p.gallery.map((g) => (
                <li key={g.image.file_id}>
                  <ProductImage img={g} size="large" />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className={styles.facts}>
          <header className={styles.header}>
            <p className={styles.meta}>{c.brand}</p>
            <h1 className="t-title-1">{c.name}</h1>
            <span className={styles.state}>
              <DataStateLabel state={c.data_state} />
            </span>
            <PriceLine />
          </header>
          {p.description ? <p>{p.description}</p> : null}
          <dl className={styles.factList}>
            <div>
              <dt>{C.details}</dt>
              <dd>
                {CATALOGUE_CATEGORY_LABEL[c.category]}
                {tags ? `. ${tags}` : ''}
                {c.styles.length ? `. ${c.styles.map((s) => s.replace(/-/g, ' ')).join(', ')}` : ''}
              </dd>
            </div>
            <div>
              <dt>{C.sizes(p.variants.length)}</dt>
              <dd>
                <ul className={styles.textList}>
                  {p.variants.map((v) => (
                    <li key={v.id}>
                      <strong>{v.label}</strong>: {sizeOf(v)}.{' '}
                      <span className={styles.meta}>{PROVENANCE_LABEL[v.size_provenance]}</span>
                      {v.finishes.length ? (
                        <span className={styles.meta}>
                          {' '}
                          Finishes:{' '}
                          {v.finishes.map((f, i) => (
                            <span key={f.slug}>
                              {i > 0 ? ', ' : null}
                              {f.label}
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
            <div>
              <dt>{C.availability}</dt>
              <dd>
                {p.availability.length === 0 ? (
                  C.noAvailability
                ) : (
                  <ul className={styles.textList}>
                    {p.availability.map((a) => (
                      <li key={`${a.variant_id}-${a.city}`}>
                        {AVAILABILITY_LABEL[a.status]} in {cityName(a.city)}
                        {p.variants.length > 1 ? ` (${label(a.variant_id)})` : ''}.{' '}
                        <span className={styles.meta}>
                          As of {shortDay(a.as_of)}, from {a.source}.
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </dd>
            </div>
            <div>
              <dt>{C.supplier}</dt>
              <dd>
                {p.supplier ? (
                  <>
                    <Link href={supplierPagePath(p.supplier.slug)}>{p.supplier.name}</Link>
                    {p.supplier.city ? `, ${cityName(p.supplier.city)}` : ''}.{' '}
                    {p.supplier.verified_on ? (
                      <span className={styles.meta}>
                        {C.supplierVerified(shortDay(p.supplier.verified_on))}
                      </span>
                    ) : null}
                    {p.supplier.public_url ? (
                      <>
                        {' '}
                        <a
                          href={p.supplier.public_url}
                          rel="noopener noreferrer nofollow"
                          target="_blank"
                        >
                          {ASK_COPY.visit}
                        </a>
                      </>
                    ) : null}
                  </>
                ) : (
                  C.noSupplier
                )}
              </dd>
            </div>
          </dl>
          {p.supplier?.takes_enquiries ? (
            <AskSupplier productId={c.id} supplierName={p.supplier.name} />
          ) : null}
        </section>
      </div>
      <section aria-labelledby="similar" className={styles.section}>
        <h2 id="similar" className="t-title-2">
          {C.similar}
        </h2>
        <p className={styles.help}>{C.similarHelp}</p>
        {p.similar.length ? (
          <ProductGrid cards={p.similar} />
        ) : (
          <p className={styles.meta}>{C.empty}</p>
        )}
      </section>
      {p.related.length ? (
        <section aria-labelledby="related" className={styles.section}>
          <h2 id="related" className="t-title-2">
            {C.related}
          </h2>
          <p className={styles.help}>{C.relatedHelp}</p>
          <ProductGrid cards={p.related} />
        </section>
      ) : null}
    </article>
  );
}
