import { PageHeader } from '@/components/admin/PageHeader';
import { AI_KNOWLEDGE_COPY } from '@/lib/ai-knowledge-model';

export default function AiKnowledgeLoading() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_KNOWLEDGE_COPY.title} />
      <p className="t-small" aria-busy="true">
        Loading the Tatva AI knowledge.
      </p>
    </>
  );
}
