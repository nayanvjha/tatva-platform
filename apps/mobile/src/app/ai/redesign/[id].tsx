import { useLocalSearchParams } from 'expo-router';
import { RoomRedesign } from '@/components/ai/RoomRedesign';

/** EC-009 redesign: `new` with `?set=` starts one from a saved room; a run id opens one. */
export default function RoomRedesignRoute() {
  const { id, set } = useLocalSearchParams<{ id: string; set?: string }>();
  return id === 'new' ? <RoomRedesign setId={set} /> : <RoomRedesign runId={id} />;
}
