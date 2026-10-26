import type { AdminStyle } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { CategoryStatus } from '@/components/admin/taxonomy';
import type { Column } from '@/components/ui/DataTable';

/** Draft, Active and Retired read as the category pills do (ADM-14 pattern). */
export function StyleStatus({ status }: { status: AdminStyle['status'] }) {
  return <CategoryStatus status={status} />;
}

/**
 * Styles columns: name, slug, status, how many projects carry it (what a retire moves) and the
 * taxonomy version it came in with. Actions only for roles that may act on some row.
 */
export function styleColumns(
  actions: ((s: AdminStyle) => ReactNode) | null,
  styles: AdminStyle[] = [],
): Column<AdminStyle>[] {
  const nameOf = (id: string | null) => styles.find((s) => s.id === id)?.name ?? '';
  return [
    { key: 'name', label: 'Name', wrap: true, render: (s) => s.name },
    { key: 'slug', label: 'Slug', wide: true, render: (s) => s.slug },
    { key: 'status', label: 'Status', render: (s) => <StyleStatus status={s.status} /> },
    { key: 'projects', label: 'Projects', align: 'end', render: (s) => s.projects_count },
    {
      key: 'version',
      label: 'Version',
      align: 'end',
      wide: true,
      render: (s) => (s.status === 'draft' ? '' : s.introduced_in),
    },
    {
      key: 'replacement',
      label: 'Replaced by',
      wide: true,
      render: (s) => (s.status === 'inactive' ? nameOf(s.replacement_id) : ''),
    },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}
