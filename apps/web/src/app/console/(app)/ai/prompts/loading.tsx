import { PageHeader } from '@/components/admin/PageHeader';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';

export default function AiPromptsLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_ADMIN_COPY.promptsTitle} />
      <p className="t-small" aria-busy="true">
        Loading Tatva AI prompts.
      </p>
    </>
  );
}
