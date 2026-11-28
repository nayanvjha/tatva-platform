import { PageHeader } from '@/components/admin/PageHeader';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';

/** AI run detail loading: the real header over a quiet line. */
export default function AiRunDetailLoading() {
  return (
    <>
      <PageHeader eyebrow="Tatva AI runs" title={AI_ADMIN_COPY.detailTitle} />
      <p className="t-small" aria-busy="true">
        Loading this run.
      </p>
    </>
  );
}
