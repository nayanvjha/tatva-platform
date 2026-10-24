import { useLocalSearchParams } from 'expo-router';
import { EnquiryScreen } from '@/components/messaging/EnquiryScreen';

/** M-03 Start an enquiry for one professional (D-P9-25, D-P9-63: by slug, as the profile links). */
export default function NewEnquiry() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <EnquiryScreen slug={String(slug ?? '')} />;
}
