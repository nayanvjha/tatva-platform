import { useLocalSearchParams } from 'expo-router';
import { MilestonesScreen } from '@/components/project-record/MilestonesScreen';

/** PR-04 Milestones (W4.04): the agreed timeline of one job, both seats. */
export default function RecordMilestones() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <MilestonesScreen key={String(id)} id={String(id ?? '')} />;
}
