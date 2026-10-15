import { AdminCategoryList, type AdminCategory } from '@tatva/contracts';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { CategoryStatus, formatDate } from '@/components/admin/taxonomy';
import { NotAvailable } from '@/components/states/NotAvailable';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Banner } from '@/components/ui/Status';
import { adminGet } from '@/lib/admin-api';
import { getAdminMe } from '@/lib/admin-session';
import { AddCategory } from './AddCategory';

export const metadata: Metadata = { title: 'Categories' };

const STATUSES = ['draft', 'active', 'inactive'] as const;
type Status = (typeof STATUSES)[number];

/** ADM-14 Categories and services (04 §ADM-14, 08 §4.8). */
export default async function CategoriesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const me = await getAdminMe();
  if (!me) redirect('/login');
  const { status: raw } = await searchParams;
  const status = STATUSES.includes(raw as Status) ? (raw as Status) : undefined;
  const res = await adminGet(
    `/taxonomy/categories${status ? `?status=${status}` : ''}`,
    AdminCategoryList,
  );
  if (!res.ok && res.status === 401) redirect('/login');
  if (!res.ok && res.status === 403) {
    return (
      <>
        <PageHeader eyebrow="Platform" title="Categories" />
        <NotAvailable title="Your role cannot open categories" code="STAFF_ROLE_REQUIRED">
          Ask a super admin if you need access.
        </NotAvailable>
      </>
    );
  }

  const canEdit = me.role !== 'support';
  const columns: Column<AdminCategory>[] = [
    { key: 'name', label: 'Name', render: (c) => c.name },
    { key: 'status', label: 'Status', render: (c) => <CategoryStatus status={c.status} /> },
    {
      key: 'registration',
      label: 'Registration',
      render: (c) => (c.requires_registration === 'coa' ? 'COA' : ''),
    },
    { key: 'services', label: 'Services', align: 'end', render: (c) => c.services_count },
    {
      key: 'verified',
      label: 'Verified professionals',
      align: 'end',
      render: (c) => c.verified_count,
    },
    ...(me.role === 'support'
      ? []
      : [
          {
            key: 'target',
            label: 'Target (internal)',
            align: 'end' as const,
            render: (c: AdminCategory) => c.target_count ?? '',
          },
        ]),
    { key: 'version', label: 'Version', align: 'end', render: (c) => c.version },
    { key: 'published', label: 'Published on', render: (c) => formatDate(c.published_at) },
  ];
  const rows = res.ok ? res.data.data : [];

  return (
    <>
      <PageHeader
        eyebrow="Platform"
        title="Categories"
        actions={canEdit ? <AddCategory role={me.role} /> : undefined}
      />
      {canEdit ? null : (
        <Banner
          tone="info"
          title="Read only"
          message="Editing requires the Ops or Super admin role."
        />
      )}
      <DataTable
        caption="Categories"
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        rowHref={(c) => `/categories/${c.id}`}
        state={res.ok ? 'ready' : 'error'}
        filtered={status !== undefined}
        clearFiltersHref="/categories"
        empty={{
          title: 'No categories yet',
          body: canEdit ? 'Add the first one.' : 'A super admin adds them.',
        }}
        toolbar={
          <FilterTabs
            label="Filter by status"
            current={status}
            tabs={[
              { href: '/categories', label: 'All', value: undefined },
              { href: '/categories?status=draft', label: 'Draft', value: 'draft' },
              { href: '/categories?status=active', label: 'Active', value: 'active' },
              { href: '/categories?status=inactive', label: 'Inactive', value: 'inactive' },
            ]}
          />
        }
        resultCount={
          res.ok ? `${rows.length} ${rows.length === 1 ? 'category' : 'categories'}` : undefined
        }
      />
    </>
  );
}
