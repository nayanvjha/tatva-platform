/*
 * 02-SCREEN-SPECS.md section 2 "Entry points" (D-ARD-01): the old redesign and versions screens hand
 * off into a workspace project while `ai_workspace` is on, and behave as before while it is off.
 * The hand-off is the 03C create route (`source_photo_set_id` or `from_redesign_run_id`; a second
 * hand-off answers the same project). Any failure shows the old screen, so nothing is lost.
 */

import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { CreateWorkspaceProject } from '@tatva/contracts';
import { Skeleton } from '@/components/States';
import { featureOn, useFeatures, useFeaturesLoaded } from '@/lib/features';
import { redesignApi } from '@/lib/redesign';
import { isUuid, workspaceApi } from '@/lib/workspace';
import { space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { workspaceHref } from './WorkspaceScreens';

/** Whether the old screens hand off (on, or on but not set up: the workspace explains). */
export function useWorkspaceOn(): { loaded: boolean; on: boolean } {
  const features = useFeatures();
  const loaded = useFeaturesLoaded();
  return { loaded, on: featureOn(features, 'ai_workspace') };
}

type Source = CreateWorkspaceProject | (() => Promise<CreateWorkspaceProject | null>);

function HandOff({ source, fallback }: { source: Source; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const body = typeof source === 'function' ? await source() : source;
        if (!live) return;
        if (!body) return setFailed(true);
        const r = await workspaceApi.create(body);
        if (!live) return;
        if (r.ok) router.replace(workspaceHref(r.data.id));
        else setFailed(true);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
    // The source is fixed for the life of the route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (failed) return <>{fallback}</>;
  return (
    <View style={s.wait} testID="ws-handoff">
      <Skeleton lines={3} />
    </View>
  );
}

/** `/ai/redesign/new?set=<id>` or `/ai/redesign/<runId>`. */
export function RedesignHandOff({
  id,
  set,
  fallback,
}: {
  id: string;
  set?: string;
  fallback: ReactNode;
}) {
  const { loaded, on } = useWorkspaceOn();
  if (!loaded) return null;
  if (!on) return <>{fallback}</>;
  if (id === 'new')
    return isUuid(set) ? (
      <HandOff source={{ source_photo_set_id: set }} fallback={fallback} />
    ) : (
      <>{fallback}</>
    );
  if (!isUuid(id)) return <>{fallback}</>;
  return <HandOff source={{ from_redesign_run_id: id }} fallback={fallback} />;
}

/** `/ai/versions/<projectId>`: a run of that project hands off; with no run the old screen stays. */
export function VersionsHandOff({
  projectId,
  fallback,
}: {
  projectId: string;
  fallback: ReactNode;
}) {
  const { loaded, on } = useWorkspaceOn();
  if (!loaded) return null;
  if (!on || !isUuid(projectId)) return <>{fallback}</>;
  return (
    <HandOff
      fallback={fallback}
      source={async () => {
        const list = await redesignApi.list(projectId);
        const run = list.items[0];
        return run ? { from_redesign_run_id: run.run.id } : null;
      }}
    />
  );
}

const s = StyleSheet.create({ wait: { flex: 1, padding: space[16], backgroundColor: c.bgPage } });
