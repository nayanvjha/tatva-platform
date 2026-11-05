import { CommunityStatus } from '@tatva/contracts';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api } from './api';

/**
 * Design Studio community switches (community Phase 1 skeleton, D-TC-31). Read once per launch and
 * again on every return to the foreground, as `useStudioStatus` reads `GET /studio/status`. Every
 * switch is off until the server says otherwise, so nothing community shows on a failed read. No UI
 * uses this yet; later phases gate their entries on it.
 */
export const communityApi = {
  status: () => api.request('/community/status', { schema: CommunityStatus }),
};

const ALL_OFF: CommunityStatus = { enabled: false, foryou: false, web: false };

let value: CommunityStatus = ALL_OFF;
let loaded = false;
let inflight: Promise<CommunityStatus> | null = null;
const listeners = new Set<() => void>();

type Snapshot = CommunityStatus & { loaded: boolean };
let snapshot: Snapshot = { ...ALL_OFF, loaded: false };
const publish = () => {
  snapshot = { ...value, loaded };
  for (const l of listeners) l();
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const current = () => snapshot;

/** Ask the server again; a failed read keeps the last answer (off if there was none). */
export function refreshCommunityStatus(): Promise<CommunityStatus> {
  if (inflight) return inflight;
  inflight = communityApi
    .status()
    .then(
      (s) => {
        value = s;
        loaded = true;
        publish();
        return value;
      },
      () => value,
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Tests only: forget the answer. */
export function resetCommunityStatus(): void {
  value = ALL_OFF;
  loaded = false;
  inflight = null;
  snapshot = { ...ALL_OFF, loaded: false };
  listeners.clear();
}

/** The three switches and whether the server has answered this launch. */
export function useCommunityStatus(): Snapshot {
  const s = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (!loaded) void refreshCommunityStatus();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshCommunityStatus();
    });
    return () => sub.remove();
  }, []);
  return s;
}

/** Whether the community is on for this launch (false until the server says so). */
export function useCommunityEnabled(): boolean {
  return useCommunityStatus().enabled;
}
