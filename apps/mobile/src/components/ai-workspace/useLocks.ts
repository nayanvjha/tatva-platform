import type { UpdateWorkspaceLocks, WorkspaceLocks } from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { workspaceApi, type WsResult } from '@/lib/workspace';

/**
 * T2 lock elements: the project's saved locks (`GET /workspace/projects/:id/locks`), read once
 * when the screen opens and kept from every `PUT` answer. A failed read (an older server, offline)
 * leaves them unknown, and the screen then shows nothing new: no "Keep parts" entry and no
 * "Kept:" line, so an older server changes nothing on screen.
 */
export function useLocks(projectId: string, readOnly: boolean) {
  const [locks, setLocks] = useState<WorkspaceLocks | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  useEffect(() => {
    if (readOnly) return;
    const ctl = new AbortController();
    void workspaceApi.locks(projectId, { signal: ctl.signal }).then((r) => {
      if (!ctl.signal.aborted && r.ok) setLocks(r.data);
    });
    return () => ctl.abort();
  }, [projectId, readOnly]);

  const save = useCallback(
    async (body: UpdateWorkspaceLocks): Promise<WsResult<WorkspaceLocks>> => {
      const r = await workspaceApi.setLocks(projectId, body);
      if (alive.current && r.ok) setLocks(r.data);
      return r;
    },
    [projectId],
  );

  return { locks, save };
}
