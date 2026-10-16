import { AdminReviewList, AppStatus } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { AdminShell, type QueueCounts } from '@/components/admin/AdminShell';
import { adminGet, publicGet } from '@/lib/admin-api';
import { past24h } from '@/lib/admin-list';
import { requireStaff } from '@/lib/admin-session';

/**
 * Every console page needs a staff session with two-step verification (08 §4.1.2); otherwise
 * ADM-01 with the reason and the route to return to. The shell also reads the queue counts for
 * the rail (only Image review has a queue today) and whether the member app is in maintenance.
 */
export default async function SignedInLayout({ children }: { children: ReactNode }) {
  const me = await requireStaff();
  const [review, status] = await Promise.all([
    adminGet('/files/review', AdminReviewList),
    publicGet('/app/status', AppStatus),
  ]);
  const counts: QueueCounts = {};
  if (review.ok && review.data.total > 0) {
    counts['/images'] = {
      count: review.data.total,
      late: review.data.data.filter((i) => past24h(i.created_at)).length,
    };
  }
  return (
    <AdminShell me={me} counts={counts} maintenance={status?.maintenance.enabled ?? false}>
      {children}
    </AdminShell>
  );
}
