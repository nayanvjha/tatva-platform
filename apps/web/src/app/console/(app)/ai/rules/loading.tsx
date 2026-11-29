import { PageHeader } from '@/components/admin/PageHeader';
import { AI_RULES_COPY } from '@/lib/ai-rules-model';

export default function AiRulesLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_RULES_COPY.title} />
      <p className="t-small" aria-busy="true">
        Loading the Tatva AI rulebook.
      </p>
    </>
  );
}
