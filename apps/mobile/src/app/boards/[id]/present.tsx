import { useLocalSearchParams } from 'expo-router';
import { PresentScreen } from '@/components/editor/PresentScreen';
import { AiPictureOwner } from '@/components/boards/AiPicture';

/** B-07 Present board for the owner (prompt 62.2, A4, D-A4-29). */
export default function PresentBoardRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return (
    <AiPictureOwner>
      <PresentScreen boardId={id} />
    </AiPictureOwner>
  );
}
