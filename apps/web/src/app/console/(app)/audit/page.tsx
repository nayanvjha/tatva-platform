import type { Metadata } from 'next';
import { AuditSearch } from '@/components/admin/g25/AuditSearch';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { requireStaff } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Audit log' };

/** G-25: the audit log (super admin, read only; each search is itself audited). */
export default async function AuditPage() {
  const me = await requireStaff();
  if (me.role !== 'super_admin')
    return (
      <PageState
        eyebrow="People and money"
        title="The audit log is for super admins"
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        Ask a super admin to look something up for you.
      </PageState>
    );
  return (
    <>
      <PageHeader
        eyebrow="People and money"
        title="Audit log"
        description="Every staff action and private read, newest first. Your search is recorded with its reason."
      />
      <AuditSearch />
    </>
  );
}
