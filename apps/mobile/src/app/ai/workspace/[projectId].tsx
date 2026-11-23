import { useLocalSearchParams } from 'expo-router';
import { FeatureGate } from '@/components/NotAvailable';
import { WorkspaceProjectRoute } from '@/components/ai-workspace/WorkspaceScreens';

/** ARD 04B one AI Redesign project (D-ARD-01, 02-SCREEN-SPECS section 2); a non-uuid id is not found. */
export default function WorkspaceProjectPage() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return (
    <FeatureGate ids={['ai_workspace']}>
      <WorkspaceProjectRoute projectId={projectId} />
    </FeatureGate>
  );
}
