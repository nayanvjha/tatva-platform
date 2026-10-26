import { useLocalSearchParams } from 'expo-router';
import { ShareBoardScreen } from '@/components/boards/ShareBoardScreen';

/** B-05 Share a board (prompt 61.4). */
export default function ShareBoardRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <ShareBoardScreen id={id} />;
}
