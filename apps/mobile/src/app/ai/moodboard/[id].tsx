import { useLocalSearchParams } from 'expo-router';
import { MoodboardScreen } from '@/components/ai/MoodboardScreen';

/** AI-06 AI moodboard (TB-3; prompt 66.6): one moodboard run. */
export default function MoodboardRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MoodboardScreen id={id} />;
}
