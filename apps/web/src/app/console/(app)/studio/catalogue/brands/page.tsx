import { AdminCatalogueMakerList, type AdminCatalogueMaker } from '@tatva/contracts';
import type { Metadata } from 'next';
import { CatalogueLinks } from '../CatalogueLinks';
import { CatalogueWrite } from '../CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CATALOGUE_BRANDS_PATH } from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue brands' };

const STATUS = { active: 'Active', paused: 'Paused', ended: 'Ended' } as const;

/** EC-004: brands (the makers of products). The demo brand holds Tatva's templates and is fixed. */
export default async function CatalogueBrandsPage() {
  const me = await requireStaff();
  const canAct = me.role !== 'support';
  const res = await adminGet('/studio/catalogue/makers', AdminCatalogueMakerList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const columns: Column<AdminCatalogueMaker>[] = [
    {
      key: 'name',
      label: 'Brand',
      wrap: true,
      render: (m) => (m.demo ? `${m.name} (fixed)` : m.name),
    },
    { key: 'slug', label: 'Short name', render: (m) => m.slug },
    { key: 'products', label: 'Products', align: 'end', render: (m) => m.product_count },
    { key: 'status', label: 'Status', render: (m) => STATUS[m.status] },
    {
      key: 'act',
      label: 'Action',
      render: (m) =>
        m.demo ? null : (
          <CatalogueWrite
            canAct={canAct}
            label={m.status === 'active' ? 'Pause' : 'Make active'}
            title={m.status === 'active' ? `Pause ${m.name}` : `Make ${m.name} active`}
            body={
              m.status === 'active'
                ? 'Its products stop showing to members.'
                : 'Its approved products show again.'
            }
            method="PATCH"
            path={`/studio/catalogue/makers/${m.id}`}
            response="maker"
            fixed={{ status: m.status === 'active' ? 'paused' : 'active' }}
          />
        ),
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title="Brands"
        description={<CatalogueLinks here={CATALOGUE_BRANDS_PATH} />}
      />
      <CatalogueWrite
        canAct={canAct}
        label="Add a brand"
        title="Add a brand"
        body="The maker whose name is on the product."
        method="POST"
        path="/studio/catalogue/makers"
        response="maker"
        variant="primary"
        fields={[
          { name: 'name', label: 'Name', kind: 'text', required: true },
          {
            name: 'slug',
            label: 'Short name',
            kind: 'text',
            required: true,
            helper: 'Lower-case letters, digits and hyphens, for example "acme-beds".',
          },
        ]}
      />
      <DataTable
        caption="Brands"
        columns={columns}
        rows={res.ok ? res.data.data : []}
        rowKey={(m) => m.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={null}
        empty={{ kind: 'filtered', title: 'No brands yet.' }}
        error={loadFailed("We couldn't load the brands.", CATALOGUE_BRANDS_PATH)}
      />
    </>
  );
}
