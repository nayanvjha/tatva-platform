import NetInfo from '@react-native-community/netinfo';
import { useSyncExternalStore } from 'react';

/**
 * A-15 connection state, one NetInfo subscription shared by every screen.
 * - online: the device reaches the internet.
 * - offline: no connection, or a captive portal or blocked network (counts as offline).
 * - reconnecting: a connection came back and is being checked (reachability not known yet).
 */
export type Connection = 'online' | 'offline' | 'reconnecting';

let current: Connection = 'online';
let unsubscribeNetInfo: (() => void) | null = null;
const listeners = new Set<() => void>();

function next(state: { isConnected: boolean | null; isInternetReachable?: boolean | null }) {
  let value: Connection;
  if (state.isConnected === false || state.isInternetReachable === false) value = 'offline';
  else if (state.isInternetReachable == null && current !== 'online') value = 'reconnecting';
  else value = 'online';
  if (value === current) return;
  current = value;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  unsubscribeNetInfo ??= NetInfo.addEventListener(next);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && unsubscribeNetInfo) {
      unsubscribeNetInfo();
      unsubscribeNetInfo = null;
      current = 'online';
    }
  };
}

const snapshot = () => current;

export function useConnection(): Connection {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Write controls are off while this is true (MVP-D-053: nothing is queued offline). */
export function useIsOffline(): boolean {
  return useConnection() !== 'online';
}

/** The reason under a write control that is off because the device is offline (A-15). */
export const OFFLINE_REASON = 'You are offline';

/**
 * The A-15 write-blocking pattern for any screen: pass `disabled` and `reason` to the primary
 * action (Button `disabled` and `reason`, ListRow `disabled` and `disabledReason`). Screens whose
 * sheet draws its own line pass it: "Connect to make changes.", "Connect to continue.".
 *
 *   const gate = useOfflineGate();
 *   <Button label="Save changes" disabled={!dirty || gate.disabled} reason={gate.reason} />
 */
export function useOfflineGate(reason: string = OFFLINE_REASON): {
  disabled: boolean;
  reason: string | undefined;
} {
  const offline = useIsOffline();
  return { disabled: offline, reason: offline ? reason : undefined };
}
