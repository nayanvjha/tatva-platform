import {
  AdminCatalogueProductList,
  AdminCatalogueSupplierList,
  CatalogueCategory,
  CatalogueReviewState,
  type AdminCatalogueProduct,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import styles from '../catalogue.module.css';
import { CatalogueLinks } from '../CatalogueLinks';
import { CatalogueWrite } from '../CatalogueWrite';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { buttonClass } from '@/components/ui/button-class';
import { DataStateLabel } from '@/components/ui/DataStateLabel';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { SelectField } from '@/components/ui/Field';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param, shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  approveBlock,
  CATALOGUE_REVIEW_PATH,
  MISSING_LABEL,
  productPath,
  REVIEW_LABEL,
} from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue review' };

type Search = Record<string, string | string[] | undefined>;

/**
 * EC-A-02 (EC-004): the review queue. Products waiting for review by default; approve (only with
 * the source's written permission on file, D-EC-05), send back with a note, or open to correct.
 * Filters by review state, supplier, category and missing field.
 */
export default async function CatalogueReviewPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireStaff();
  const sp = await searchParams;
  const canAct = me.role !== 'support';
  const reviewParam = CatalogueReviewState.safeParse(param(sp.review));
  const review = reviewParam.success ? reviewParam.data : 'in_review';
  const categoryParam = CatalogueCategory.safeParse(param(sp.category));
  const filters = {
    review,
    supplier_id: param(sp.supplier_id),
    category: categoryParam.success ? categoryParam.data : undefined,
    missing: param(sp.missing),
  };
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) query.set(k, v);
  const [res, sup] = await Promise.all([
    adminGet(`/studio/catalogue/products?${query.toString()}`, AdminCatalogueProductList),
    adminGet('/studio/catalogue/suppliers', AdminCatalogueSupplierList),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const here = (extra: Record<string, string | undefined>) =>
    hrefWith(CATALOGUE_REVIEW_PATH, { ...filters, ...extra });

  const columns: Column<AdminCatalogueProduct>[] = [
    {
      key: 'name',
      label: 'Product',
      wrap: true,
      render: (p) => <Link href={productPath(p.id)}>{p.name}</Link>,
    },
    { key: 'maker', label: 'Brand', render: (p) => p.maker },
    { key: 'supplier', label: 'Supplier', render: (p) => p.supplier ?? 'None' },
    {
      key: 'source',
      label: 'Source',
      wrap: true,
      render: (p) =>
        p.source
          ? `${p.source.name}${p.source.permission_on_file ? '' : ' (no permission on file)'}`
          : 'Not chosen',
    },
    { key: 'state', label: 'State', render: (p) => <DataStateLabel state={p.data_state} /> },
    { key: 'updated', label: 'Changed', render: (p) => shortDate(p.updated_at) },
    {
      key: 'act',
      label: 'Action',
      wide: true,
      render: (p) => {
        const block = approveBlock(p);
        if (!canAct) return 'Operations only';
        return (
          <div className={styles.actions}>
            {p.review_state !== 'approved' ? (
              block ? (
                <span className={styles.help}>{block}</span>
              ) : (
                <CatalogueWrite
                  label="Approve"
                  title={`Approve ${p.name}`}
                  body="Members can see it once its brand, source and supplier are active."
                  method="POST"
                  path={`/studio/catalogue/products/${p.id}/approve`}
                  response="productDetail"
                  variant="primary"
                />
              )
            ) : null}
            {p.review_state !== 'rejected' && p.maker_slug !== 'tatva-demo' ? (
              <CatalogueWrite
                label="Send back"
                title={`Send back ${p.name}`}
                body="Members stop seeing it. Say what needs fixing; it is kept in the history."
                method="POST"
                path={`/studio/catalogue/products/${p.id}/reject`}
                response="productDetail"
                fields={[
                  { name: 'note', label: 'What needs fixing', kind: 'textarea', required: true },
                ]}
              />
            ) : null}
          </div>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Review queue"
        description={<CatalogueLinks here={CATALOGUE_REVIEW_PATH} />}
      />
      <FilterTabs
        label="Review state"
        current={review}
        tabs={CatalogueReviewState.options.map((r) => ({
          href: here({ review: r }),
          label: REVIEW_LABEL[r],
          value: r,
        }))}
      />
      <FilterTabs
        label="Missing"
        current={filters.missing}
        tabs={[
          { href: here({ missing: undefined }), label: 'Anything', value: undefined },
          ...(['source', 'permission', 'price', 'image', 'size_evidence'] as const).map((m) => ({
            href: here({ missing: m }),
            label: MISSING_LABEL[m],
            value: m,
          })),
        ]}
      />
      <form method="get" action={CATALOGUE_REVIEW_PATH} className={styles.actions}>
        <input type="hidden" name="review" value={review} />
        {filters.missing ? <input type="hidden" name="missing" value={filters.missing} /> : null}
        <SelectField label="Supplier" name="supplier_id" defaultValue={filters.supplier_id ?? ''}>
          <option value="">Any supplier</option>
          {(sup.ok ? sup.data.data : []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField label="Category" name="category" defaultValue={filters.category ?? ''}>
          <option value="">Any category</option>
          {CatalogueCategory.options.map((c) => (
            <option key={c} value={c}>
              {c.replace(/_/g, ' ')}
            </option>
          ))}
        </SelectField>
        <button type="submit" className={buttonClass('secondary', 'sm')}>
          Show
        </button>
      </form>
      <DataTable
        caption="Products to review"
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={
          res.ok ? `${res.data.total} ${res.data.total === 1 ? 'product' : 'products'}` : null
        }
        empty={{
          kind: 'filtered',
          title: review === 'in_review' ? 'Nothing is waiting for review.' : 'No products here.',
          line: 'Products a staff member enters or imports land here first.',
        }}
        error={loadFailed("We couldn't load the review queue.", here({}))}
      />
    </>
  );
}
