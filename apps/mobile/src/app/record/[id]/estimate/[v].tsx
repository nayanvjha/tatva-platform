import { Redirect, useLocalSearchParams } from 'expo-router';
import { EstimateScreen } from '@/components/project-record/EstimateScreen';

/** PR-02 Estimate, one version (PR-1). */
export default function RecordEstimate() {
  const { id, v } = useLocalSearchParams<{ id: string; v: string }>();
  const version = Number(v);
  if (!id || !Number.isInteger(version) || version < 1) return <Redirect href={'/messages'} />;
  return <EstimateScreen key={`${id}:${version}`} id={String(id)} version={version} />;
}
