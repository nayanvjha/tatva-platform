import type { RoomType } from '@tatva/contracts';
import { useLocalSearchParams } from 'expo-router';
import { MoodboardScreen } from '@/components/ai/MoodboardScreen';

/** AI-06 AI moodboard (TB-3; prompt 66.6): one moodboard run. */
export default function MoodboardRoute() {
  const { id, room } = useLocalSearchParams<{ id: string; room?: string }>();
  return <MoodboardScreen id={id} room={(room as RoomType | undefined) ?? null} />;
}
