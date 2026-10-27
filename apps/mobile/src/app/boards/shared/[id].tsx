import { useLocalSearchParams } from 'expo-router';
import { SharedBoardScreen } from '@/components/boards/SharedBoardScreen';

/** B-06 Shared board view (prompt 61.5): `id` is the board, `conversationId` the thread. */
export default function SharedBoardRoute() {
  const { id = '', conversationId = '' } = useLocalSearchParams<{
    id: string;
    conversationId: string;
  }>();
  return <SharedBoardScreen boardId={id} conversationId={conversationId} />;
}
