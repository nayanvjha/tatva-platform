import { useLocalSearchParams } from 'expo-router';
import { BoardDetailScreen } from '@/components/boards/BoardDetailScreen';
import { AiPictureOwner } from '@/components/boards/AiPicture';

/** B-02 Board detail (prompt 61.2). */
export default function BoardRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  // T2-3b: the owner's board, so its concept pictures load.
  return (
    <AiPictureOwner>
      <BoardDetailScreen id={id} />
    </AiPictureOwner>
  );
}
