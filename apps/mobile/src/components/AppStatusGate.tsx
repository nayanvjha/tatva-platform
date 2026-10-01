import Constants from 'expo-constants';
import type { ReactNode } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';
import { ApiError, NetworkError } from '@/lib/api';
import { useAppStatus } from '@/lib/app-status';
import { needsUpdate, storeUrl } from '@/lib/version';
import { color } from '@/theme';
import { Button } from './Button';
import { ForceUpdateScreen } from './States';
import { StatusScreen } from './StatusScreen';

/**
 * Checks GET /app/status before showing the app. Maintenance (A-23) and "cannot reach Tatva"
 * are full-screen states with a retry; the error code is shown so support can trace it. Below the
 * server's minimum version the app is blocked by the update screen (A-16, MVP-D-118).
 */
export function AppStatusGate({ children }: { children: ReactNode }) {
  const { state, refresh } = useAppStatus();

  if (state.kind === 'loading') {
    return (
      <View style={styles.loading} accessibilityLabel="Loading" accessibilityRole="progressbar">
        <ActivityIndicator color={color.textSecondary} />
      </View>
    );
  }

  if (state.kind === 'error') {
    const offline = state.error instanceof NetworkError;
    const code =
      state.error instanceof ApiError ? state.error.code : offline ? 'NETWORK' : 'UNKNOWN';
    return (
      <StatusScreen
        title={offline ? "We can't reach Tatva right now." : 'Tatva could not start.'}
        body={
          offline
            ? 'Check your connection and try again. Nothing you have done has been lost.'
            : 'Try again in a moment. If it keeps happening, contact support with the code below.'
        }
        footnote={`Code: ${code}`}
        action={<Button label="Try again" onPress={() => void refresh()} />}
      />
    );
  }

  const platform = Platform.OS === 'ios' ? 'ios' : 'android';
  if (needsUpdate(state.status, platform, Constants.expoConfig?.version)) {
    const url = storeUrl(
      platform,
      Constants.expoConfig?.android?.package,
      process.env.EXPO_PUBLIC_IOS_APP_STORE_ID,
    );
    return <ForceUpdateScreen onUpdate={url ? () => void Linking.openURL(url) : undefined} />;
  }

  if (state.status.maintenance.enabled) {
    const ends = state.status.maintenance.ends_at;
    const until = ends
      ? new Date(ends).toLocaleTimeString('en-IN', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'Asia/Kolkata',
        })
      : null;
    return (
      <StatusScreen
        title="Tatva is being updated."
        body={
          until
            ? `We are making planned improvements and expect to be back by ${until}. Your account and messages are safe.`
            : 'We are making planned improvements. Your account and messages are safe.'
        }
        action={<Button label="Check again" variant="secondary" onPress={() => void refresh()} />}
      />
    );
  }

  return <>{children}</>;
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.bgPage,
  },
});
