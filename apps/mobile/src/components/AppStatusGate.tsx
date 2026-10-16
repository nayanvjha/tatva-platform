import type { AppStatus } from '@tatva/contracts';
import Constants from 'expo-constants';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, StyleSheet, View } from 'react-native';
import { ApiError, NetworkError } from '@/lib/api';
import { useAppStatus, type AppStatusState } from '@/lib/app-status';
import { useConnection } from '@/lib/connection';
import { formatTime } from '@/lib/dates';
import { needsUpdate, storeUrl } from '@/lib/version';
import { color } from '@/theme';
import { Button } from './Button';
import { ForceUpdateScreen } from './States';
import { StatusScreen } from './StatusScreen';

/** A-23 re-check while the screen is in the foreground (global-states, PROPOSED). */
export const MAINTENANCE_RECHECK_MS = 60_000;

const A15_TITLE = "We can't reach Tatva right now.";
const A23_TITLE = 'Tatva is being updated.';

function maintenanceBody(m: AppStatus['maintenance']): string {
  // An unplanned stop carries a message key (07 §8.5); its copy is the sheet's error variant.
  if (m.message_key) {
    return 'We are fixing a problem and will be back as soon as we can. Nothing you have saved has been lost.';
  }
  const ends = m.ends_at && Date.parse(m.ends_at) > Date.now() ? m.ends_at : null;
  return ends
    ? `We are making planned improvements and expect to be back by ${formatTime(ends)} IST. Your account and messages are safe.`
    : 'We are making planned improvements. Your account and messages are safe.';
}

/** A-15 body: first try, after a failed retry, or the device is online but Tatva is not. */
function offlineBody(state: AppStatusState, deviceOnline: boolean, retried: boolean): string {
  const err = state.kind === 'error' ? state.error : null;
  if (err instanceof NetworkError && (err.timedOut || deviceOnline)) {
    return "We can't reach Tatva. Your connection may be slow or blocked. Try again in a moment.";
  }
  return retried
    ? 'Still offline. We will reconnect automatically when your connection is back.'
    : 'Check your connection and try again. Nothing you have done has been lost.';
}

/**
 * Checks GET /app/status before showing the app (global-states flow "At launch"):
 * - A-15: no response at launch is a full screen with "Try again" ("Trying again" while it
 *   runs, "Still offline" after a failed retry, the not-responding variant when the device is
 *   online); it reconnects by itself when the connection returns.
 * - A-16: below the server's minimum version, the update screen (MVP-D-118).
 * - A-23: maintenance, with "Check again" ("Checking"), "Still updating" after a check that
 *   finds it still on, and a re-check every 60 s in the foreground.
 * Once the app has rendered, these states are drawn over it instead of replacing it, so the
 * screen the person was on and any draft survive (A-23 "Service back, preserved screen"); a
 * lost connection mid-session is the offline strip, not this screen.
 */
export function AppStatusGate({ children }: { children: ReactNode }) {
  const { state, refresh } = useAppStatus();
  const connection = useConnection();
  const [mounted, setMounted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retried, setRetried] = useState(false);
  const [stillUpdating, setStillUpdating] = useState(false);
  const lastConnection = useRef(connection);

  const status = state.kind === 'ready' ? state.status : null;
  const maintenance = status?.maintenance.enabled ? status.maintenance : null;
  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  const blockedByVersion =
    status !== null && needsUpdate(status, platform, Constants.expoConfig?.version);
  const appReady = status !== null && !maintenance && !blockedByVersion;

  // Derived from the status as it changes (React's "adjust state during render" pattern).
  if (appReady && !mounted) setMounted(true);
  if (!maintenance && stillUpdating) setStillUpdating(false);
  if (state.kind !== 'error' && retried) setRetried(false);

  // A-15: reconnect automatically when the connection comes back.
  useEffect(() => {
    const before = lastConnection.current;
    lastConnection.current = connection;
    if (state.kind === 'error' && before !== 'online' && connection === 'online') void refresh();
  }, [connection, state.kind, refresh]);

  // A-23: re-check every 60 s while the app is in the foreground.
  useEffect(() => {
    if (!maintenance) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh();
    }, MAINTENANCE_RECHECK_MS);
    return () => clearInterval(timer);
  }, [maintenance, refresh]);

  async function tryAgain(kind: 'offline' | 'maintenance') {
    setBusy(true);
    const next = await refresh();
    setBusy(false);
    if (kind === 'offline' && next.kind === 'error') setRetried(true);
    if (kind === 'maintenance' && next.kind === 'ready' && next.status.maintenance.enabled)
      setStillUpdating(true);
  }

  let gate: ReactNode = null;
  if (state.kind === 'loading' && !mounted) {
    gate = (
      <View style={styles.loading} accessibilityLabel="Loading" accessibilityRole="progressbar">
        <ActivityIndicator color={color.textSecondary} />
      </View>
    );
  } else if (state.kind === 'error' && !mounted) {
    const offline = state.error instanceof NetworkError;
    const code =
      state.error instanceof ApiError ? state.error.code : offline ? 'NETWORK' : 'UNKNOWN';
    gate = (
      <StatusScreen
        title={offline ? A15_TITLE : 'Tatva could not start.'}
        body={
          offline
            ? offlineBody(state, connection === 'online', retried)
            : 'Try again in a moment. If it keeps happening, contact support with the code below.'
        }
        footnote={`Code: ${code}`}
        action={
          <Button
            label="Try again"
            loading={busy}
            loadingLabel="Trying again"
            onPress={() => void tryAgain('offline')}
          />
        }
      />
    );
  } else if (blockedByVersion) {
    const url = storeUrl(
      platform,
      Constants.expoConfig?.android?.package,
      process.env.EXPO_PUBLIC_IOS_APP_STORE_ID,
    );
    gate = <ForceUpdateScreen onUpdate={url ? () => void Linking.openURL(url) : undefined} />;
  } else if (maintenance) {
    gate = (
      <StatusScreen
        title={A23_TITLE}
        body={maintenanceBody(maintenance)}
        footnote={stillUpdating ? 'Still updating. We will check again in a minute.' : undefined}
        action={
          <Button
            label="Check again"
            variant="secondary"
            loading={busy}
            loadingLabel="Checking"
            onPress={() => void tryAgain('maintenance')}
          />
        }
      />
    );
  }

  if (!mounted) return <>{gate}</>;
  return (
    <View style={styles.fill}>
      <View
        style={styles.fill}
        importantForAccessibility={gate ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={!!gate}
      >
        {children}
      </View>
      {gate ? (
        <View style={styles.cover} accessibilityViewIsModal>
          {gate}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cover: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: color.bgPage,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.bgPage,
  },
});
