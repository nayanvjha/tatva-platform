import type { AdminReviewItem } from '@tatva/contracts';
import { Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/Status';
import { past24h, waitText } from '@/lib/admin-list';

const PURPOSE: Record<AdminReviewItem['purpose'], string> = {
  cover: 'Profile image',
  portfolio: 'Portfolio photo',
};

/**
 * Image review columns, in the ADM-21 queue pattern (admin moderation sheet): what it is, whose,
 * why it waits, how long (tabular, right-aligned) and one pill, "Past 24 h", only when late.
 * No thumbnail in the list.
 */
export function imageColumns(
  actions: ((i: AdminReviewItem) => ReactNode) | null,
  now = Date.now(),
): Column<AdminReviewItem>[] {
  return [
    { key: 'kind', label: 'Image', render: (i) => PURPOSE[i.purpose] },
    { key: 'person', label: 'Uploaded by', render: (i) => i.owner_name ?? 'No name yet' },
    {
      key: 'reason',
      label: 'Reason',
      render: (i) =>
        i.moderation_status === 'flagged' ? 'Flagged by the image check' : 'New upload',
    },
    {
      key: 'status',
      label: 'Status',
      render: (i) =>
        past24h(i.created_at, now) ? (
          <StatusPill tone="warning" icon={Clock} label="Past 24 h" />
        ) : null,
    },
    {
      key: 'waiting',
      label: 'Waiting',
      align: 'end',
      render: (i) => waitText(i.created_at, now),
    },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}
