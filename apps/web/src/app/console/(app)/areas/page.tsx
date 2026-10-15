import { AdminLocalityList, type AdminLocality } from '@tatva/contracts';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/admin/PageHeader';
import { ActiveStatus, SUPER_ONLY } from '@/components/admin/taxonomy';
import styles from '@/components/admin/taxonomy.module.css';
import { NotAvailable } from '@/components/states/NotAvailable';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { getAdminMe } from '@/lib/admin-session';
import { AddArea, AreaActions } from './AreaDialogs';

export const metadata: Metadata = { title: 'Areas' };

/** ADM-15 Areas: the Gurugram locality list (04 §ADM-15, 08 §4.8.8). */
export default async function AreasPage() {
  const me = await getAdminMe();
  if (!me) redirect('/login');
  const res = await adminGet('/locations', AdminLocalityList);
  if (!res.ok && res.status === 401) redirect('/login');
  if (!res.ok && res.status === 403) {
    return (
      <>
        <PageHeader eyebrow="Platform" title="Areas" />
        <NotAvailable title="Your role cannot open areas" code="STAFF_ROLE_REQUIRED">
          Areas are managed by a super admin; ops can read them.
        </NotAvailable>
      </>
    );
  }
  const isSuper = me.role === 'super_admin';
  const columns: Column<AdminLocality>[] = [
    { key: 'name', label: 'Name', render: (l) => l.name },
    { key: 'slug', label: 'Slug', render: (l) => <span className={styles.mono}>{l.slug}</span> },
    { key: 'zone', label: 'Zone', render: (l) => l.zone ?? '' },
    { key: 'pincode', label: 'Pincode', render: (l) => l.pincode ?? '' },
    {
      key: 'pros',
      label: 'Professionals serving',
      align: 'end',
      render: (l) => l.verified_professionals,
    },
    { key: 'status', label: 'Status', render: (l) => <ActiveStatus active={l.active} /> },
    {
      key: 'actions',
      label: 'Actions',
      render: (l) => <AreaActions locality={l} canEdit={isSuper} />,
    },
  ];
  const rows = res.ok ? res.data.data : [];
  return (
    <>
      <PageHeader eyebrow="Platform" title="Areas" actions={<AddArea canEdit={isSuper} />} />
      {isSuper ? null : (
        <p className={styles.note}>Read only. Adding and editing areas: {SUPER_ONLY}</p>
      )}
      <DataTable
        caption="Gurugram areas"
        columns={columns}
        rows={rows}
        rowKey={(l) => l.id}
        state={res.ok ? 'ready' : 'error'}
        empty={{
          title: 'No localities yet',
          body: 'Add Gurugram localities to let professionals choose where they work.',
        }}
        resultCount={
          res.ok ? `${rows.length} areas, ${rows.filter((l) => l.active).length} active` : undefined
        }
      />
    </>
  );
}
