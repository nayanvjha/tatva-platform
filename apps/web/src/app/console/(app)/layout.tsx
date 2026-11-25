import { AdminDashboard, AdminReviewList, AppFeatures, AppStatus } from '@tatva/contracts';
import type { ReactNode } from 'react';
import { AdminShell, type QueueCounts } from '@/components/admin/AdminShell';
import { adminGet, publicGet } from '@/lib/admin-api';
import { past24h } from '@/lib/admin-list';
import { requireStaff } from '@/lib/admin-session';
import { dashboardCounts } from '@/lib/operations';

/**
 * Every console page needs a staff session with two-step verification (08 §4.1.2); otherwise
 * ADM-01 with the reason and the route to return to. The shell also reads the queue counts for
 * the rail: Image review, and from ADM-02's counts Verifications (Ops and Super admin; the
 * pending count is the ops alert for new submissions and re-reviews, NTF-07 and NTF-09, D-P7-55)
 * and Reports (open reports plus held images, ops sheet open item 429; P14.1-3). Past 24 hours
 * turns a badge to the warning tone (NTF-08). And whether the member app is in maintenance.
 */
export default async function SignedInLayout({ children }: { children: ReactNode }) {
  const me = await requireStaff();
  const [review, status, dashboard, features] = await Promise.all([
    adminGet('/files/review', AdminReviewList),
    publicGet('/app/status', AppStatus),
    adminGet('/dashboard', AdminDashboard),
    publicGet('/app/features', AppFeatures),
  ]);
  const counts: QueueCounts = dashboard.ok ? dashboardCounts(dashboard.data) : {};
  if (review.ok && review.data.total > 0) {
    counts['/images'] = {
      count: review.data.total,
      late: review.data.data.filter((i) => past24h(i.created_at)).length,
    };
  }
  return (
    <AdminShell
      me={me}
      counts={counts}
      collectionsOn={features?.flags.design_collections_admin?.state === 'on'}
      maintenance={
        dashboard.ok ? dashboard.data.maintenance_enabled : (status?.maintenance.enabled ?? false)
      }
    >
      {children}
    </AdminShell>
  );
}
