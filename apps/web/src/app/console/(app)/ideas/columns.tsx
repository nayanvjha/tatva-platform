import type { AdminIdeaRow } from '@tatva/contracts';
import type { ReactNode } from 'react';
import type { Column } from '@/components/ui/DataTable';
import { shortDate } from '@/lib/admin-list';

/**
 * Ideas columns (MB-6): the project and who made it, the room and styles, the tags (with their
 * remove controls when given) and, on the Excluded tab, when it was excluded.
 */
export function ideaColumns(
  slots: {
    tags: (r: AdminIdeaRow) => ReactNode;
    actions: ((r: AdminIdeaRow) => ReactNode) | null;
  },
  excluded = false,
): Column<AdminIdeaRow>[] {
  return [
    { key: 'project', label: 'Project', wrap: true, render: (r) => r.project_title },
    {
      key: 'professional',
      label: 'Professional',
      render: (r) => r.professional_name ?? 'No name yet',
    },
    { key: 'room', label: 'Room', render: (r) => r.room_type ?? 'Not set' },
    {
      key: 'styles',
      label: 'Styles',
      wide: true,
      render: (r) => (r.styles.length ? r.styles.join(', ') : 'None'),
    },
    { key: 'tags', label: 'Tags', wrap: true, render: slots.tags },
    ...(excluded
      ? [
          {
            key: 'excluded',
            label: 'Excluded on',
            render: (r: AdminIdeaRow) => shortDate(r.excluded_at),
          },
        ]
      : []),
    ...(slots.actions ? [{ key: 'actions', label: 'Actions', render: slots.actions }] : []),
  ];
}

/** Tags as plain text, for the loading state and for Support's read-only view. */
export const tagText = (r: AdminIdeaRow) =>
  r.tags.length ? r.tags.map((t) => t.name).join(', ') : 'No tags';
