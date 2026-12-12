import { useLocalSearchParams } from 'expo-router';
import { SharedProjectScreen } from '@/components/messaging/SharedProjectScreen';

/** P2.5 (087) Shared project: `shareId` is the share, `conversationId` the thread it was sent in. */
export default function SharedProjectRoute() {
  const { shareId = '', conversationId = '' } = useLocalSearchParams<{
    shareId: string;
    conversationId: string;
  }>();
  return <SharedProjectScreen shareId={shareId} conversationId={conversationId} />;
}
