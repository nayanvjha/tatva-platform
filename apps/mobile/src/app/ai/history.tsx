import { useLocalSearchParams } from 'expo-router';
import { AiHistory } from '@/components/ai/AiHistory';

/** AI-10 My AI designs and drafts (prompt 68.1); `focus` opens it at one design (A1, D-A1-29). */
export default function AiHistoryRoute() {
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  return <AiHistory focus={typeof focus === 'string' ? focus : undefined} />;
}
