import type { PatchWorkspaceReading } from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { featureState, type Features } from './features';
import type { WorkspaceProjectHook } from './workspace';

/** A fresh "Read again" nonce (the API accepts 8 to 64 of letters, digits, dash, underscore). */
export function readingNonce(): string {
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${rand()}${rand()}`;
}

/**
 * ARD 05: the room reading's actions for one open project on the phone (the web hook's rules). The
 * reading starts by itself once per visit when the project has a photo, no reading yet, room
 * reading is on and the phone is online. "Read again" sends a new nonce (a new run); the server
 * replays a repeat with the same nonce. A 503 `AI_DISABLED` marks "not set up".
 */
export function useReadingControls(ws: WorkspaceProjectHook, features: Features, offline: boolean) {
  const [busy, setBusy] = useState(false);
  const [refusedNotSetUp, setRefusedNotSetUp] = useState(false);
  const tried = useRef(false);
  const p = ws.project;
  const flag = featureState(features, 'photo_analysis');
  const notSetUp = flag === 'not_set_up' || flag === 'off' || refusedNotSetUp;
  const { startReading, editReading, cancelReading } = ws;

  const start = useCallback(
    async (nonce?: string) => {
      setBusy(true);
      const r = await startReading({ accept_warnings: true, ...(nonce ? { nonce } : {}) });
      setBusy(false);
      if (!r.ok && r.code === 'AI_DISABLED') setRefusedNotSetUp(true);
      return r.ok;
    },
    [startReading],
  );

  const shouldStart =
    !!p && p.reading === null && !!p.source_photo_set_id && !notSetUp && !offline && !ws.cachedAt;
  useEffect(() => {
    if (!shouldStart || tried.current) return;
    tried.current = true;
    void start();
  }, [shouldStart, start]);

  const edit = useCallback(
    async (patch: PatchWorkspaceReading) => {
      setBusy(true);
      const r = await editReading(patch);
      setBusy(false);
      return r.ok;
    },
    [editReading],
  );

  return {
    busy,
    notSetUp,
    retry: () => void start(readingNonce()),
    cancel: () => void cancelReading(),
    edit,
  };
}
