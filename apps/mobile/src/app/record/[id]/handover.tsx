import { useLocalSearchParams } from 'expo-router';
import { HandoverScreen } from '@/components/project-record/HandoverScreen';

/** PR-06 Handover (W4.02): the line check, outstanding items and the handover pack, both seats. */
export default function RecordHandover() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <HandoverScreen key={String(id)} id={String(id ?? '')} />;
}
