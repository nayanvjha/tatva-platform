import { useLocalSearchParams } from 'expo-router';
import { RoomPhoto } from '@/components/ai/RoomPhoto';

/** AI-02 Room photo (TB2.4; prompt 66.2). */
export default function RoomPhotoRoute() {
  const { intent } = useLocalSearchParams<{ intent?: string }>();
  return <RoomPhoto intent={intent === 'redesign' ? 'redesign' : undefined} />;
}
