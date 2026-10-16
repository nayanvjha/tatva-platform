import { AdminReviewList, AdminVerificationList, AppStatus } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { AdminShell, type QueueCounts } from '@/components/admin/AdminShell';
import { adminGet, publicGet } from '@/lib/admin-api';
import { past24h } from '@/lib/admin-list';
import { requireStaff } from '@/lib/admin-session';

/**
 * Every console page needs a staff session with two-step verification (08 §4.1.2); otherwise
 * ADM-01 with the reason and the route to return to. The shell also reads the queue counts for
 * the rail (Image review, and Verifications for ops and super admin: the pending count is the ops
 * alert for new submissions and re-reviews, NTF-07 and NTF-09, D-P7-55; past 24 hours turns it to
 * the warning tone, NTF-08) and whether the member app is in maintenance.
 */
export default async function SignedInLayout({ children }: { children: ReactNode }) {
  const me = await requireStaff();
  // Support has no verification access (D-P7-39): the queue is not requested for that role.
  const verifies = me.role === 'ops' || me.role === 'super_admin';
  const [review, status, verifications] = await Promise.all([
    adminGet('/files/review', AdminReviewList),
    publicGet('/app/status', AppStatus),
    verifies ? adminGet('/verifications?status=pending', AdminVerificationList) : null,
  ]);
  const counts: QueueCounts = {};
  if (review.ok && review.data.total > 0) {
    counts['/images'] = {
      count: review.data.total,
      late: review.data.data.filter((i) => past24h(i.created_at)).length,
    };
  }
  if (verifications?.ok && verifications.data.counts.pending > 0) {
    counts['/verifications'] = {
      count: verifications.data.counts.pending,
      late: verifications.data.counts.past_24h,
    };
  }
  return (
    <AdminShell me={me} counts={counts} maintenance={status?.maintenance.enabled ?? false}>
      {children}
    </AdminShell>
  );
}
