import type { VastuWallFacing, WorkspaceBudgetBand, WorkspaceRoomOptions } from '@tatva/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { workspaceApi } from '@/lib/workspace';

/**
 * RR-8: the project's room options (`GET /workspace/projects/:id/room-options`): the budget band,
 * the wall's direction and the Vastu guidance for that wall. Loaded again when `refreshKey`
 * changes (the Vastu switch or the room type was saved). A failed load leaves the options unknown:
 * the budget row then shows "Not set" and the Vastu panel shows the payload's lines, so an older
 * server changes nothing on screen.
 *
 * `bandForRequest` is the band the generate request should carry: `undefined` (no key, the server
 * uses the saved band) until the member changes the band on this screen, then their choice (null
 * for "Not set"), so a press right after a change never races the save.
 */
export function useRoomOptions(projectId: string, refreshKey: string, readOnly: boolean) {
  const [options, setOptions] = useState<WorkspaceRoomOptions | null>(null);
  const [band, setBandState] = useState<WorkspaceBudgetBand | null>(null);
  const [bandTouched, setBandTouched] = useState(false);
  const [facingSaving, setFacingSaving] = useState(false);
  const [facingFailed, setFacingFailed] = useState(false);
  const touched = useRef(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  useEffect(() => {
    const ctl = new AbortController();
    void workspaceApi.roomOptions(projectId, { signal: ctl.signal }).then((r) => {
      if (ctl.signal.aborted || !r.ok) return;
      setOptions(r.data);
      if (!touched.current) setBandState(r.data.budget_band);
    });
    return () => ctl.abort();
  }, [projectId, refreshKey]);

  const setBand = useCallback(
    (next: WorkspaceBudgetBand | null) => {
      if (readOnly) return;
      touched.current = true;
      setBandState(next);
      setBandTouched(true);
      // Saved so it is remembered; the next generate also carries it, so a lost save loses nothing.
      void workspaceApi.setRoomOptions(projectId, { budget_band: next }).then((r) => {
        if (alive.current && r.ok) setOptions(r.data);
      });
    },
    [projectId, readOnly],
  );

  const setFacing = useCallback(
    (next: VastuWallFacing) => {
      if (readOnly) return;
      setFacingSaving(true);
      setFacingFailed(false);
      void workspaceApi.setRoomOptions(projectId, { wall_facing: next }).then((r) => {
        if (!alive.current) return;
        setFacingSaving(false);
        if (r.ok) setOptions(r.data);
        else if (!r.aborted) setFacingFailed(true);
      });
    },
    [projectId, readOnly],
  );

  return {
    options,
    band,
    setBand,
    bandForRequest: bandTouched ? band : undefined,
    facing: {
      facing: options?.wall_facing ?? null,
      guidance: options?.vastu ?? null,
      onChange: setFacing,
      saving: facingSaving,
      failed: facingFailed,
    },
  };
}
