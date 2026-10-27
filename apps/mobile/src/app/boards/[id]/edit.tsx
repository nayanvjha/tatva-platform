import { useLocalSearchParams } from 'expo-router';
import { BoardEditor } from '@/components/boards/BoardEditor';

/** B-03 edit (prompt 61.3). */
export default function EditBoardRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <BoardEditor boardId={id} />;
}
