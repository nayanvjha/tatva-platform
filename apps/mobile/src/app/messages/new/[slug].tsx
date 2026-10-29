import { useLocalSearchParams } from 'expo-router';
import { EnquiryScreen } from '@/components/messaging/EnquiryScreen';

/**
 * M-03 Start an enquiry for one professional (D-P9-25, D-P9-63: by slug, as the profile links).
 * `from=idea&idea={id}` marks an enquiry started on C-02 (D-A2-05, D-A2-13): ids only, never text.
 */
export default function NewEnquiry() {
  const { slug, from, idea } = useLocalSearchParams<{
    slug: string;
    from?: string;
    idea?: string;
  }>();
  const ideaId =
    from === 'idea' && typeof idea === 'string' && /^[0-9a-f-]{36}$/.test(idea) ? idea : null;
  return <EnquiryScreen slug={String(slug ?? '')} fromIdea={ideaId} />;
}
