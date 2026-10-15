import { AdminReviewList, type AdminReviewItem } from '@tatva/contracts';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/admin/PageHeader';
import { NotAvailable } from '@/components/states/NotAvailable';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { getAdminMe } from '@/lib/admin-session';
import { ReviewActions } from './ReviewActions';

export const metadata: Metadata = { title: 'Image review' };

const PURPOSE: Record<AdminReviewItem['purpose'], string> = {
  cover: 'Profile image',
  portfolio: 'Portfolio photo',
};

const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

/**
 * Image review (D-RW-04): every profile and portfolio image waits here until ops approve it,
 * because launch runs without an automated moderator. Support can look; ops decide.
 */
export default async function ImageReviewPage() {
  const me = await getAdminMe();
  if (!me) redirect('/login');
  const res = await adminGet('/files/review', AdminReviewList);
  if (!res.ok && res.status === 401) redirect('/login');
  if (!res.ok && res.status === 403) {
    return (
      <>
        <PageHeader eyebrow="Waiting on us" title="Image review" />
        <NotAvailable title="Your role cannot open image review" code="STAFF_ROLE_REQUIRED">
          Image review is for ops, support and super admins.
        </NotAvailable>
      </>
    );
  }
  const canDecide = me.role === 'ops' || me.role === 'super_admin';
  const columns: Column<AdminReviewItem>[] = [
    { key: 'kind', label: 'Image', render: (i) => PURPOSE[i.purpose] },
    { key: 'person', label: 'Uploaded by', render: (i) => i.owner_name ?? 'No name yet' },
    { key: 'when', label: 'Uploaded', render: (i) => when.format(new Date(i.created_at)) },
    {
      key: 'status',
      label: 'Why it waits',
      render: (i) => (i.moderation_status === 'flagged' ? 'Flagged by the checker' : 'New upload'),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (i) => <ReviewActions item={i} canDecide={canDecide} />,
    },
  ];
  const rows = res.ok ? res.data.data : [];
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Image review" />
      <DataTable
        caption="Images waiting for review, oldest first"
        columns={columns}
        rows={rows}
        rowKey={(i) => i.file_id}
        state={res.ok ? 'ready' : 'error'}
        empty={{
          title: 'Nothing to review',
          body: 'New profile and portfolio images appear here until someone approves them.',
        }}
        resultCount={res.ok ? `${res.data.total} waiting` : undefined}
      />
    </>
  );
}
