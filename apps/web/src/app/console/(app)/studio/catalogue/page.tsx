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
  CATALOGUE_FINISHES_PATH,
  CATALOGUE_IMPORT_PATH,
  CATALOGUE_PATH,
  priceLine,
  productProvenance,
} from '@/lib/catalogue-model';
import { RetireButton } from './CatalogueActions';

export const metadata: Metadata = { title: 'Catalogue' };

type Search = Record<string, string | string[] | undefined>;

/**
 * DS-032 catalogue list (BF-092): products with category, maker, variant count, size provenance,
 * the last price date, status, and the import runs. Full management (edit, assets, licences) is
 * DS-066; here only list, retire and restore. Prices are staff data: they never reach a member
 * before SD-12 (D-BF-0920).
 */
export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireStaff();
  const sp = await searchParams;
  const pageNo = Math.max(1, Math.floor(Number(param(sp.page) ?? 1)) || 1);
  const canAct = me.role !== 'support';
  const [res, runs] = await Promise.all([
    adminGet(`/studio/catalogue/products?page=${pageNo}`, AdminCatalogueProductList),
    adminGet('/studio/catalogue/imports', CatalogueImportRunList),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const total = res.ok ? res.data.total : 0;
  const here = (extra: Record<string, string | number | undefined> = {}) =>
    hrefWith(CATALOGUE_PATH, extra);

  const columns: Column<AdminCatalogueProduct>[] = [
    { key: 'name', label: 'Product', wrap: true, render: (p) => p.name },
    { key: 'maker', label: 'Maker', render: (p) => p.maker },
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
        description={
          <>
            <Link href={CATALOGUE_IMPORT_PATH}>Import a file</Link>
            {' · '}
            <Link href={CATALOGUE_FINISHES_PATH}>Finishes</Link>
          </>
        }
      />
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
