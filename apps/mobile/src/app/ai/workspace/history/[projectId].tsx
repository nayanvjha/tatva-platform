import { router, useLocalSearchParams } from 'expo-router';
import { FeatureGate } from '@/components/NotAvailable';
import { RedesignVersions } from '@/components/ai/RedesignVersions';
import { WorkspaceNotFound, workspaceHref } from '@/components/ai-workspace/WorkspaceScreens';
import { isUuid } from '@/lib/workspace';

/**
 * ARD 04B full version history of an AI Redesign project (02-SCREEN-SPECS section 4.8): restore with
 * undo, compare any two, the note as the name until P10 adds `label`, share and export through the
 * existing sheets, and duplicate opening the copy in the workspace.
 */
export default function WorkspaceHistoryRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return (
    <FeatureGate ids={['ai_workspace']}>
      {isUuid(projectId) ? (
        <RedesignVersions
          projectId={projectId}
          onDuplicated={(id) => router.replace(workspaceHref(id))}
        />
      ) : (
        <WorkspaceNotFound />
      )}
    </FeatureGate>
  );
}
