import {
  CATALOGUE_BROWSE_PAGE_SIZE,
  type CatalogueBrowseResult,
  type CatalogueBrowseSort,
  type CatalogueFacetValue,
} from '@tatva/contracts';
import Link from 'next/link';
import { productsHref, type ProductFilters } from '@/lib/web-products';
import { ProductGrid, WEB_PRODUCTS_COPY as C } from './ProductCard';
import styles from './products.module.css';

const SORT_LABEL: Record<CatalogueBrowseSort, string> = {
  relevance: 'Best match',
  name: 'Name',
  newest: 'Newest',
  width: 'Narrowest first',
};

/** Width bands for the filter links, in millimetres (plain bands, not a guess about the room). */
export const WIDTH_BANDS: readonly { label: string; min?: number; max?: number }[] = [
  { label: 'Up to 600 mm', max: 600 },
  { label: '600 to 1,200 mm', min: 600, max: 1200 },
  { label: '1,200 to 1,800 mm', min: 1200, max: 1800 },
  { label: '1,800 mm and wider', min: 1800 },
];

type Filters = ProductFilters & { page?: number };

/** One facet group as links (works without script); one choice per group, a second tap clears it. */
function FacetLinks({
  base,
  filters,
  name,
  label,
  values,
}: {
  base: string;
  filters: Filters;
  name: 'brand' | 'material' | 'colour' | 'style';
  label: string;
  values: readonly CatalogueFacetValue[];
}) {
  const chosen = filters[name];
  if (values.length === 0 && !chosen) return null;
  return (
    <div className={styles.group} role="group" aria-label={label}>
      <span className={styles.groupLabel}>{label}</span>
      {values.map((v) => {
        const on = chosen === v.value;
        return (
          <Link
            key={v.value}
            href={productsHref(base, {
              ...filters,
              page: undefined,
              [name]: on ? undefined : v.value,
            })}
            className={on ? `${styles.chip} ${styles.chipOn}` : styles.chip}
            aria-current={on ? 'true' : undefined}
          >
            {v.label} <span className={styles.count}>{v.count}</span>
          </Link>
        );
      })}
    </div>
  );
}

/** EC-P-02 filters: brand, material, colour, style, width, availability, data state and sort. */
export function ProductFiltersPanel({
  base,
  filters,
  result,
  searching,
}: {
  base: string;
  filters: Filters;
  result: CatalogueBrowseResult;
  searching: boolean;
}) {
  const f = { ...filters, page: undefined };
  const toggle = (key: 'verified_only', on: boolean) =>
    productsHref(base, { ...f, [key]: on ? undefined : true });
  return (
    <nav aria-label={C.filters} className={styles.filters}>
      <FacetLinks
        base={base}
        filters={filters}
        name="brand"
        label={C.brand}
        values={result.facets.brands}
      />
      <FacetLinks
        base={base}
        filters={filters}
        name="material"
        label={C.materials}
        values={result.facets.materials}
      />
      <FacetLinks
        base={base}
        filters={filters}
        name="colour"
        label={C.colours}
        values={result.facets.colours}
      />
      <FacetLinks
        base={base}
        filters={filters}
        name="style"
        label={C.styles}
        values={result.facets.styles}
      />
      <div className={styles.group} role="group" aria-label="Width">
        <span className={styles.groupLabel}>Width</span>
        {WIDTH_BANDS.map((b) => {
          const on = filters.min_width_mm === b.min && filters.max_width_mm === b.max;
          return (
            <Link
              key={b.label}
              href={productsHref(base, {
                ...f,
                min_width_mm: on ? undefined : b.min,
                max_width_mm: on ? undefined : b.max,
              })}
              className={on ? `${styles.chip} ${styles.chipOn}` : styles.chip}
              aria-current={on ? 'true' : undefined}
            >
              {b.label}
            </Link>
          );
        })}
      </div>
      <div className={styles.group} role="group" aria-label="Checks">
        <span className={styles.groupLabel}>Show</span>
        <Link
          href={toggle('verified_only', filters.verified_only === true)}
          className={filters.verified_only ? `${styles.chip} ${styles.chipOn}` : styles.chip}
          aria-current={filters.verified_only ? 'true' : undefined}
        >
          {C.verifiedOnly}
        </Link>
        <Link
          href={productsHref(base, { ...f, in_city: filters.in_city ? undefined : 'gurugram' })}
          className={filters.in_city ? `${styles.chip} ${styles.chipOn}` : styles.chip}
          aria-current={filters.in_city ? 'true' : undefined}
        >
          {C.inCity}
        </Link>
      </div>
      <div className={styles.group} role="group" aria-label={C.sort}>
        <span className={styles.groupLabel}>{C.sort}</span>
        {(Object.keys(SORT_LABEL) as CatalogueBrowseSort[])
          .filter((s) => s !== 'relevance' || searching)
          .map((s) => {
            const on = result.sort === s;
            return (
              <Link
                key={s}
                href={productsHref(base, { ...f, sort: s })}
                className={on ? `${styles.chip} ${styles.chipOn}` : styles.chip}
                aria-current={on ? 'true' : undefined}
              >
                {SORT_LABEL[s]}
              </Link>
            );
          })}
      </div>
    </nav>
  );
}

/** The results with their count, the empty state and the page links. */
export function ProductResults({
  base,
  filters,
  result,
  emptyText,
}: {
  base: string;
  filters: Filters;
  result: CatalogueBrowseResult;
  emptyText: string;
}) {
  const page = result.page;
  const pages = Math.max(1, Math.ceil(result.total / CATALOGUE_BROWSE_PAGE_SIZE));
  const filtered = Object.entries(filters).some(
    ([k, v]) => k !== 'sort' && k !== 'page' && k !== 'q' && v !== undefined,
  );
  if (result.data.length === 0)
    return (
      <p role="status" className={styles.empty}>
        {filtered ? C.empty : emptyText}{' '}
        {filtered ? <Link href={productsHref(base, { q: filters.q })}>{C.clear}</Link> : null}
      </p>
    );
  return (
    <section aria-label={C.results(result.total)} className={styles.results}>
      <p className={styles.meta}>{C.results(result.total)}</p>
      <ProductGrid cards={result.data} />
      {pages > 1 ? (
        <nav aria-label="Pages" className={styles.pager}>
          {page > 1 ? (
            <Link href={productsHref(base, { ...filters, page: page - 1 })}>{C.previous}</Link>
          ) : null}
          <span className={styles.meta}>
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link href={productsHref(base, { ...filters, page: page + 1 })}>{C.more}</Link>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}

/** EC-P-03 text search as a plain GET form (works without script). */
export function ProductSearchForm({ q, on }: { q?: string; on: boolean }) {
  if (!on) return <p className={styles.meta}>{C.searchOff}</p>;
  return (
    <form role="search" action="/products/search" method="get" className={styles.search}>
      <label htmlFor="product-q" className={styles.groupLabel}>
        {C.searchLabel}
      </label>
      <input
        id="product-q"
        name="q"
        type="search"
        minLength={2}
        maxLength={80}
        defaultValue={q ?? ''}
        placeholder={C.searchPlaceholder}
        className={styles.searchInput}
      />
      <button type="submit" className={styles.searchButton}>
        {C.searchButton}
      </button>
    </form>
  );
}
