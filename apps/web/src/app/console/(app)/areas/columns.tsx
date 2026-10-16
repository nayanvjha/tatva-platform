import type { AdminLocality } from '@tatva/contracts';
import styles from '@/components/admin/console.module.css';
import { ActiveStatus } from '@/components/admin/taxonomy';
import type { Column } from '@/components/ui/DataTable';
import type { ReactNode } from 'react';

/**
 * ADM-15 columns (admin shell 31.8). Slug leaves the list below 1280 (it stays in Edit); a
 * missing pincode reads "Not set" in tertiary ink. Operations has no Actions column.
 */
export function areaColumns(
  actions: ((l: AdminLocality) => ReactNode) | null,
): Column<AdminLocality>[] {
  return [
    { key: 'name', label: 'Name', render: (l) => l.name },
    { key: 'slug', label: 'Slug', wide: true, render: (l) => l.slug },
    { key: 'zone', label: 'Zone', render: (l) => l.zone ?? '' },
    {
      key: 'pincode',
      label: 'Pincode',
      render: (l) => l.pincode ?? <span className={styles.tertiary}>Not set</span>,
    },
    {
      key: 'pros',
      label: (
        <>
          Professionals
          <br />
          serving
        </>
      ),
      align: 'end',
      render: (l) => l.verified_professionals,
    },
    { key: 'status', label: 'Status', render: (l) => <ActiveStatus active={l.active} /> },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}
