import { useLocalSearchParams } from 'expo-router';
import { BriefDocument } from '@/components/ai/BriefDocument';

/** AI-05 design brief, the document (TB-3; prompt 66.5): one brief run. */
export default function BriefRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <BriefDocument id={id} />;
}
