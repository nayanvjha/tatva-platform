import { useLocalSearchParams } from 'expo-router';
import { SharedBoardScreen } from '@/components/boards/SharedBoardScreen';

/** B-06 owner preview (tatva-boards "B-06 / Owner preview"), from B-05 "Preview what they'll see". */
export default function BoardPreviewRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <SharedBoardScreen boardId={id} preview />;
}
