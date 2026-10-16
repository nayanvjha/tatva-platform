import type { AdminCategory } from '@tatva/contracts';
import { CategoryStatus } from '@/components/admin/taxonomy';
import type { Column } from '@/components/ui/DataTable';
import { shortDate } from '@/lib/admin-list';
import { registrationLabel } from '@/lib/taxonomy-model';

/** Table columns by role: Support has no Target column (12 §8.5 item 3). */
export function categoryColumns(role: 'ops' | 'support' | 'super_admin'): Column<AdminCategory>[] {
  return [
    { key: 'name', label: 'Name', wrap: true, render: (c) => c.name },
    { key: 'status', label: 'Status', render: (c) => <CategoryStatus status={c.status} /> },
    {
      key: 'registration',
      label: 'Registration',
      render: (c) => registrationLabel(c.requires_registration),
    },
    { key: 'services', label: 'Services', align: 'end', render: (c) => c.services_count },
    {
      key: 'verified',
      label: (
        <>
          Verified
          <br />
          professionals
        </>
      ),
      align: 'end',
      render: (c) => c.verified_count,
    },
    ...(role === 'support'
      ? []
      : [
          {
            key: 'target',
            label: 'Target',
            align: 'end' as const,
            render: (c: AdminCategory) => c.target_count ?? '',
          },
        ]),
    {
      key: 'version',
      label: 'Version',
      align: 'end',
      wide: true,
      render: (c) => (c.status === 'draft' && !c.published_at ? '' : c.version),
    },
    {
      key: 'published',
      label: 'Published on',
      wide: true,
      render: (c) => shortDate(c.published_at) || 'Not yet',
    },
  ];
}
