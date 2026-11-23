import { useLocalSearchParams } from 'expo-router';
import { FeatureGate } from '@/components/NotAvailable';
import { WorkspaceHome, WorkspaceStart } from '@/components/ai-workspace/WorkspaceScreens';

/**
 * ARD 04B AI Redesign home (D-ARD-01, 02-SCREEN-SPECS section 1): the member's designs and the
 * sample rooms; `?new=1` is a new design and `?sample=<file>` a new design from a sample room.
 */
export default function WorkspaceHomeRoute() {
  const { new: fresh, sample } = useLocalSearchParams<{ new?: string; sample?: string }>();
  return (
    <FeatureGate ids={['ai_workspace']}>
      {fresh || sample ? <WorkspaceStart sample={sample ?? null} /> : <WorkspaceHome />}
    </FeatureGate>
  );
}
