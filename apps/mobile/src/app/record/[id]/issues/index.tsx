import { useLocalSearchParams } from 'expo-router';
import { IssuesScreen } from '@/components/project-record/IssuesScreen';

/** PR-05 Snags and issues (W4.01): the snag list of one job, both seats. */
export default function RecordIssues() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <IssuesScreen key={String(id)} id={String(id ?? '')} />;
}
