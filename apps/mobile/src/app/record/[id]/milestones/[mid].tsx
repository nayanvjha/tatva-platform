import { Redirect, useLocalSearchParams } from 'expo-router';
import { MilestoneDetailScreen } from '@/components/project-record/MilestoneDetailScreen';

/** PR-04a Milestone (homeowner) with the PR-12 update actions (professional), W4.04. */
export default function RecordMilestone() {
  const { id, mid } = useLocalSearchParams<{ id: string; mid: string }>();
  if (!id || !mid) return <Redirect href={'/messages'} />;
  return <MilestoneDetailScreen key={`${id}:${mid}`} id={String(id)} mid={String(mid)} />;
}
