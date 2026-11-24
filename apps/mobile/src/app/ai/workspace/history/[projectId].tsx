import type { WorkspaceRun } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { FeatureGate } from '@/components/NotAvailable';
import { RedesignVersions } from '@/components/ai/RedesignVersions';
import { WorkspaceNotFound, workspaceHref } from '@/components/ai-workspace/WorkspaceScreens';
import { t } from '@/components/ai-workspace/workspace-copy';
import { versionKept } from '@/components/ai-workspace/workspace-model';
import { isUuid, workspaceApi } from '@/lib/workspace';

/**
 * ARD 04B full version history of an AI Redesign project (02-SCREEN-SPECS section 4.8): restore with
 * undo, compare any two, the note as the name until P10 adds `label`, share and export through the
 * existing sheets, and duplicate opening the copy in the workspace. ARD 06: versions made for a
 * concept say "Kept" or "Not kept", read from the project's concepts (one project read; no tag
 * when it fails).
 */
export default function WorkspaceHistoryRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const [runs, setRuns] = useState<WorkspaceRun[]>([]);
  useEffect(() => {
    if (!isUuid(projectId)) return;
    const ctl = new AbortController();
    void workspaceApi.get(projectId, { signal: ctl.signal }).then((r) => {
      if (r.ok) setRuns(r.data.runs);
    });
    return () => ctl.abort();
  }, [projectId]);
  return (
    <FeatureGate ids={['ai_workspace']}>
      {isUuid(projectId) ? (
        <RedesignVersions
          projectId={projectId}
          onDuplicated={(id) => router.replace(workspaceHref(id))}
          keptWord={(v) => {
            const kept = versionKept(v, runs);
            return kept === null ? null : kept ? t('ws.canvas.kept') : t('ws.canvas.not_kept');
          }}
        />
      ) : (
        <WorkspaceNotFound />
      )}
    </FeatureGate>
  );
}
