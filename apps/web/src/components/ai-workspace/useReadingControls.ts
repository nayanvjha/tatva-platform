'use client';

import type { AppFeatures, PatchWorkspaceReading } from '@tatva/contracts';
import { newKey } from './workspace-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { featureState } from '@/components/ai-helpers/ai-model';
import type { WorkspaceProjectHook } from './useWorkspaceProject';

/**
 * ARD 05: the room reading's actions for one open project. The reading starts by itself once per
 * visit when the project has a photo, no reading yet, room reading is on and the page is online
 * (prompt 05 section G "not started": auto start). "Read again" sends a new nonce, so it is a new
 * run; the server replays a repeat with the same nonce. A 503 `AI_DISABLED` marks "not set up".
 */
export function useReadingControls(
  ws: WorkspaceProjectHook,
  features: AppFeatures,
  online: boolean,
) {
  const [busy, setBusy] = useState(false);
  const [refusedNotSetUp, setRefusedNotSetUp] = useState(false);
  const tried = useRef(false);
  const p = ws.project;
  const flag = featureState(features, 'photo_analysis');
  const notSetUp = flag === 'not_set_up' || flag === 'off' || refusedNotSetUp;

  const start = useCallback(
    async (nonce?: string) => {
      setBusy(true);
      const r = await ws.startReading({ accept_warnings: true, ...(nonce ? { nonce } : {}) });
      setBusy(false);
      if (!r.ok && r.code === 'AI_DISABLED') setRefusedNotSetUp(true);
      return r.ok;
    },
    [ws],
  );

  const shouldStart = !!p && p.reading === null && !!p.source_photo_set_id && !notSetUp && online;
  useEffect(() => {
    if (!shouldStart || tried.current) return;
    tried.current = true;
    void start();
  }, [shouldStart, start]);

  const edit = useCallback(
    async (patch: PatchWorkspaceReading) => {
      setBusy(true);
      const r = await ws.editReading(patch);
      setBusy(false);
      return r.ok;
    },
    [ws],
  );

  return {
    busy,
    notSetUp,
    retry: () => void start(newKey()),
    cancel: () => void ws.cancelReading(),
    edit,
  };
}
