import type { Metadata } from 'next';
import { requireStaff } from '@/lib/admin-session';
import { OverdueIssuesScreen } from './OverdueIssuesScreen';

export const metadata: Metadata = { title: 'Overdue snags and issues' };

/**
 * W4.01 ADM-PR-02: snags and issues past their due date on every job, read only. Every staff role
 * may open it (as ADM-PR-01); the read happens in the browser after the access reason and is
 * audited with it.
 */
export default async function OverdueIssuesPage() {
  await requireStaff();
  return <OverdueIssuesScreen />;
}
