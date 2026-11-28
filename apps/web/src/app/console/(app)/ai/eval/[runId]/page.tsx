import type { Metadata } from 'next';
import { EvalReview } from '@/components/admin/ai/eval/EvalReview';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { ButtonLink } from '@/components/ui/Button';
import { requireStaff } from '@/lib/admin-session';
import { EVAL_COPY } from '../columns';

export const metadata: Metadata = { title: 'Blind review' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ARD 12 blind A/B review of one eval run (prompt 12 E and G). Pairs, ratings and the summary are
 * browser calls (EvalReview), so each pair's signed links are fresh. No provider name reaches the
 * page until the summary says revealed.
 */
export default async function AiEvalReviewPage({ params }: { params: Promise<{ runId: string }> }) {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={EVAL_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {EVAL_COPY.forbiddenLine}
      </PageState>
    );
  }
  const { runId } = await params;
  if (!UUID.test(runId)) {
    return (
      <PageState
        eyebrow="Waiting on us"
        title="This eval run was not found"
        action={{ href: '/ai/eval', label: 'Back to Tatva AI eval' }}
        code="NOT_FOUND"
      >
        Check the link, or open the run from the Tatva AI eval list.
      </PageState>
    );
  }
  return (
    <>
      <PageHeader eyebrow="Tatva AI eval" title={EVAL_COPY.reviewTitle} />
      <EvalReview runId={runId} />
      <div>
        <ButtonLink href="/ai/eval" size="sm">
          Back to Tatva AI eval
        </ButtonLink>
      </div>
    </>
  );
}
