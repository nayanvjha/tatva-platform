import { useLocalSearchParams } from 'expo-router';
import { RoomReading } from '@/components/ai/RoomReading';

/** AI-03 Your room (TB2.4; prompt 66.3): one room reading, with the photo when it came from AI-02. */
export default function RoomReadingRoute() {
  const { id, file, uri } = useLocalSearchParams<{ id: string; file?: string; uri?: string }>();
  return <RoomReading id={id} fileId={file} uri={uri} />;
}
