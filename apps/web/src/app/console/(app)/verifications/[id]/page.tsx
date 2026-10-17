import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { PageState } from '@/components/admin/PageState';
import { requireStaff } from '@/lib/admin-session';
import { QUEUE_COPY } from '@/lib/verification-queue';
import { CaseWorkspace } from './CaseWorkspace';

export const metadata: Metadata = { title: 'Verification case' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADM-24 Verification case. The case itself is read in the browser, after the access reason is
 * given, so the reason travels in `X-Access-Reason` and the read is audited with it (VERIFY-010).
 * Support has no verification access: the forbidden page, and no case data is requested
 * (D-P7-39). Each case is its own workspace (keyed), so "Next case" starts fresh and asks for
 * its own reason.
 */
export default async function VerificationCasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await requireStaff();
  const { id } = await params;
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={QUEUE_COPY.forbiddenCase}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {QUEUE_COPY.forbiddenLine}
      </PageState>
    );
  }
  if (!UUID.test(id)) notFound();
  return <CaseWorkspace key={id} caseId={id} />;
}
