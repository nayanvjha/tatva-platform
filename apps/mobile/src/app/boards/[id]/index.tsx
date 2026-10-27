import { useLocalSearchParams } from 'expo-router';
import { BoardDetailScreen } from '@/components/boards/BoardDetailScreen';

/** B-02 Board detail (prompt 61.2). */
export default function BoardRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <BoardDetailScreen id={id} />;
}
