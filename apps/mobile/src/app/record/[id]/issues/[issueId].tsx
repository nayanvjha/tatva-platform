import { Redirect, useLocalSearchParams } from 'expo-router';
import { IssueDetailScreen } from '@/components/project-record/IssueDetailScreen';

/** PR-05a one snag or issue (W4.01), both seats. */
export default function RecordIssue() {
  const { id, issueId } = useLocalSearchParams<{ id: string; issueId: string }>();
  if (!id || !issueId) return <Redirect href={'/messages'} />;
  return <IssueDetailScreen key={`${id}:${issueId}`} id={String(id)} issueId={String(issueId)} />;
}
