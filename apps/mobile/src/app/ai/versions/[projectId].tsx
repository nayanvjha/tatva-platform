import { useLocalSearchParams } from 'expo-router';
import { RedesignVersions } from '@/components/ai/RedesignVersions';
import { VersionsHandOff } from '@/components/ai-workspace/WorkspaceHandOff';

/**
 * EC-011 versions of a redesign project (spec EC-R-10). ARD 04B: while `ai_workspace` is on, a
 * project with a redesign run hands off into the AI Redesign workspace; without a run it stays here.
 */
export default function RedesignVersionsRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return (
    <VersionsHandOff projectId={projectId} fallback={<RedesignVersions projectId={projectId} />} />
  );
}
