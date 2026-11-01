import { useLocalSearchParams } from 'expo-router';
import { PresentScreen } from '@/components/editor/PresentScreen';

/** B-07 read-only for the person a board was shared with (B-06 "View arrangement", D-A4-15). */
export default function PresentSharedBoardRoute() {
  const { id = '', conversationId = '' } = useLocalSearchParams<{
    id: string;
    conversationId: string;
  }>();
  return <PresentScreen boardId={id} conversationId={conversationId} />;
}
