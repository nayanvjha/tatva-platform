import { useLocalSearchParams } from 'expo-router';
import { EstimateEditorScreen } from '@/components/project-record/EstimateEditorScreen';

/** PR-11 Estimate editor (PR-1, professional). */
export default function RecordEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EstimateEditorScreen key={String(id)} id={String(id ?? '')} />;
}
