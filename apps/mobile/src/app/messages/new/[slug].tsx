import { useLocalSearchParams } from 'expo-router';
import { EnquiryScreen } from '@/components/messaging/EnquiryScreen';

/**
 * M-03 Start an enquiry for one professional (D-P9-25, D-P9-63: by slug, as the profile links).
 * `from=idea&idea={id}` marks an enquiry started on C-02 (D-A2-05, D-A2-13), and
 * `from=studio&design={id}` one started on ST-02 (TC-2, D-TC-16): ids only, never text.
 */
export default function NewEnquiry() {
  const { slug, from, idea, design } = useLocalSearchParams<{
    slug: string;
    from?: string;
    idea?: string;
    design?: string;
  }>();
  const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v);
  const ideaId = from === 'idea' && isId(idea) ? idea : null;
  const designId = from === 'studio' && isId(design) ? design : null;
  return <EnquiryScreen slug={String(slug ?? '')} fromIdea={ideaId} fromDesign={designId} />;
}
