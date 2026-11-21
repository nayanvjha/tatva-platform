import {
  AdminCatalogueProductList,
  CatalogueImportRunList,
  type AdminCatalogueProduct,
  type CatalogueImportRun,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param, shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  CATALOGUE_PATH,
  MISSING_LABEL,
  REVIEW_LABEL,
  priceLine,
  productPath,
  productProvenance,
} from '@/lib/catalogue-model';
import { buttonClass } from '@/components/ui/button-class';
import { DataStateLabel } from '@/components/ui/DataStateLabel';
import { Field } from '@/components/ui/Field';
import styles from './catalogue.module.css';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { RetireButton } from './CatalogueActions';
import { CatalogueLinks } from './CatalogueLinks';

export const metadata: Metadata = { title: 'Catalogue' };

type Search = Record<string, string | string[] | undefined>;

/**
 * DS-032 catalogue list (BF-092), extended by EC-004: products with brand, supplier, data state,
 * review state, category, variant count, size provenance, the last price date and status, with
 * search and the review and "missing" filters; each product opens its detail page (EC-A-03). Prices are staff data: they never reach a member
 * before SD-12 (D-BF-0920).
 */
export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const pageNo = Math.max(1, Math.floor(Number(param(sp.page) ?? 1)) || 1);
  const canAct = me.role !== 'support';
  // EC-004: search, review state and "missing" filters (EC-A-02), all in the address.
  const filters = {
    q: param(sp.q),
    review: param(sp.review),
    missing: param(sp.missing),
  };
  const query = new URLSearchParams({ page: String(pageNo) });
  for (const [k, v] of Object.entries(filters)) if (v) query.set(k, v);
  const [res, runs] = await Promise.all([
    adminGet(`/studio/catalogue/products?${query.toString()}`, AdminCatalogueProductList),
    adminGet('/studio/catalogue/imports', CatalogueImportRunList),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const total = res.ok ? res.data.total : 0;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith(CATALOGUE_PATH, { ...filters, ...extra });

  const columns: Column<AdminCatalogueProduct>[] = [
    {
      key: 'name',
      label: 'Product',
      wrap: true,
      render: (p) => <Link href={productPath(p.id)}>{p.name}</Link>,
    },
    { key: 'maker', label: 'Brand', render: (p) => p.maker },
    { key: 'supplier', label: 'Supplier', render: (p) => p.supplier ?? 'None' },
    { key: 'state', label: 'State', render: (p) => <DataStateLabel state={p.data_state} /> },
    { key: 'review', label: 'Review', render: (p) => REVIEW_LABEL[p.review_state] },
    { key: 'category', label: 'Category', render: (p) => p.category.replace(/_/g, ' ') },
    { key: 'variants', label: 'Variants', align: 'end', render: (p) => p.variants.length },
    { key: 'size', label: 'Sizes', wrap: true, render: (p) => productProvenance(p) },
    {
      key: 'price',
      label: 'Last price',
      wrap: true,
      wide: true,
      render: (p) => (p.prices[0] ? priceLine(p.prices[0]) : 'No price yet'),
    },
    {
      key: 'status',
      label: 'Status',
      render: (p) => (p.status === 'active' ? 'Listed' : 'Retired'),
    },
    {
      key: 'act',
      label: 'Action',
      render: (p) =>
        p.maker_slug === 'tatva-demo' ? (
          'Demo template'
        ) : (
          <RetireButton id={p.id} name={p.name} status={p.status} canAct={canAct} />
        ),
    },
  ];
  const runColumns: Column<CatalogueImportRun>[] = [
    { key: 'when', label: 'When', render: (r) => shortDate(r.created_at) },
    { key: 'kind', label: 'File', render: (r) => (r.kind === 'products' ? 'Products' : 'Prices') },
    { key: 'mode', label: 'Kind', render: (r) => (r.dry_run ? 'Check' : 'Import') },
    { key: 'rows', label: 'Rows', align: 'end', render: (r) => r.rows_total },
    { key: 'failed', label: 'With problems', align: 'end', render: (r) => r.rows_failed },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio"
        title="Catalogue"
        description={<CatalogueLinks here={CATALOGUE_PATH} />}
      />
      <FilterTabs
        label="Review state"
        current={filters.review}
        tabs={[
          { href: hrefWith(CATALOGUE_PATH, { q: filters.q }), label: 'All', value: undefined },
          ...(['in_review', 'approved', 'rejected'] as const).map((r) => ({
            href: hrefWith(CATALOGUE_PATH, { q: filters.q, review: r }),
            label: REVIEW_LABEL[r],
            value: r,
          })),
        ]}
      />
      <FilterTabs
        label="Missing"
        current={filters.missing}
        tabs={[
          {
            href: here({ missing: undefined, page: undefined }),
            label: 'Anything',
            value: undefined,
          },
          ...(['source', 'permission', 'price', 'image', 'size_evidence'] as const).map((m) => ({
            href: here({ missing: m, page: undefined }),
            label: MISSING_LABEL[m],
            value: m,
          })),
        ]}
      />
      <form method="get" action={CATALOGUE_PATH} role="search" className={styles.actions}>
        {filters.review ? <input type="hidden" name="review" value={filters.review} /> : null}
        <Field
          label="Search by product, brand or supplier"
          name="q"
          defaultValue={filters.q ?? ''}
          minLength={2}
          maxLength={60}
        />
        <button type="submit" className={buttonClass('secondary', 'sm')}>
          Search
        </button>
      </form>
      <DataTable
        caption="Catalogue products"
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={res.ok ? `${total} ${total === 1 ? 'product' : 'products'}` : null}
        empty={{
          kind: 'filtered',
          title: 'No products yet.',
          line: 'Import a products file to start.',
        }}
        error={loadFailed("We couldn't load the catalogue.", here({ page: pageNo }))}
        pager={
          res.ok
            ? {
                range:
                  rows.length === 0
                    ? null
                    : `${(pageNo - 1) * 50 + 1} to ${(pageNo - 1) * 50 + rows.length} of ${total}`,
                prevHref: pageNo > 1 ? here({ page: pageNo - 1 }) : null,
                nextHref:
                  (pageNo - 1) * 50 + rows.length < total ? here({ page: pageNo + 1 }) : null,
              }
            : undefined
        }
      />
      <DataTable
        caption="Import runs"
        columns={runColumns}
        rows={runs.ok ? runs.data.data : []}
        rowKey={(r) => r.id}
        state={runs.ok ? 'ready' : 'error'}
        resultCount={null}
        empty={{ kind: 'filtered', title: 'No files checked or imported yet.' }}
        error={loadFailed("We couldn't load the import runs.", here())}
      />
    </>
  );
}
