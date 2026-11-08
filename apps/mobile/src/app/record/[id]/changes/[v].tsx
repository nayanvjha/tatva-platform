import { Redirect, useLocalSearchParams } from 'expo-router';
import { ChangesScreen } from '@/components/project-record/ChangesScreen';

/** PR-03 Changes to accept (PR-1): a version against the agreed one. */
export default function RecordChanges() {
  const { id, v } = useLocalSearchParams<{ id: string; v: string }>();
  const version = Number(v);
  if (!id || !Number.isInteger(version) || version < 2) return <Redirect href={'/messages'} />;
  return <ChangesScreen key={`${id}:${version}`} id={String(id)} version={version} />;
}
