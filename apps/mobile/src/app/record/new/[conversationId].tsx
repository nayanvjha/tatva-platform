import { Redirect, useLocalSearchParams } from 'expo-router';
import { StartProjectScreen } from '@/components/project-record/StartProjectScreen';

/** PR-10 Start a project (PR-1), from the composer Tools menu in M-02. */
export default function RecordNew() {
  const { conversationId } = useLocalSearchParams<{ conversationId: string }>();
  if (!conversationId) return <Redirect href={'/messages'} />;
  return <StartProjectScreen conversationId={String(conversationId)} />;
}
