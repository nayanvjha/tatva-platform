// Also installed by index.ts, the app entry, which runs before Expo Router loads any layout.
import '@/lib/crypto-polyfill';
import { IBMPlexSans_400Regular, IBMPlexSans_500Medium } from '@expo-google-fonts/ibm-plex-sans';
import { Spectral_500Medium } from '@expo-google-fonts/spectral';
import * as Sentry from '@sentry/react-native';
import { scrubReportBreadcrumb, scrubReportEvent } from '@tatva/core';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { useFlushOnBackground } from '@/lib/analytics';
import { useRouteScreenViews } from '@/lib/screen-ids';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppStatusGate } from '@/components/AppStatusGate';
import { CrashScreen } from '@/components/CrashScreen';
import { ToastProvider } from '@/components/Overlays';
import { PushManager } from '@/components/notifications/PushManager';
import { OfflineBanner } from '@/components/States';
import { SystemNotices } from '@/components/SystemNotices';
import { AppStatusProvider } from '@/lib/app-status';
import { AuthProvider } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { color, FONT } from '@/theme';

void SplashScreen.preventAutoHideAsync();

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
if (dsn) {
  // No personal data, no screenshots, no session replay (SRS privacy rules).
  // MVP-T30: the same scrubbing as the API and the worker (no phones, e-mails, tokens or queries).
  Sentry.init({
    dsn,
    sendDefaultPii: false,
    attachScreenshot: false,
    tracesSampleRate: 0,
    beforeSend: (event) => scrubReportEvent(event),
    beforeBreadcrumb: (b) => scrubReportBreadcrumb(b),
  });
}

function RootLayout() {
  // The fonts are embedded at build time (D-P2-07), so on a current binary these names are
  // already loaded on the first frame and nothing waits. A binary built before embedding (an
  // update over the air, an older development build) still loads them here.
  const [fontsLoaded, fontError] = useFonts({
    [FONT.display]: Spectral_500Medium,
    [FONT.text]: IBMPlexSans_400Regular,
    [FONT.textMedium]: IBMPlexSans_500Medium,
  });
  const ready = fontsLoaded || fontError !== null;
  // The AI routes exist only while `features.ai` is on (MB-8, AC-1): off, `/ai` is not registered.
  const flags = useAppFlags();
  // ANALYTICS-005: one screen view per route, and the queue sent when the app goes to the background.
  useRouteScreenViews();
  useFlushOnBackground();

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  return (
    // A4 (D-A4-07): the board editor's gestures need the handler's root above every screen.
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <AppStatusProvider>
          <AppStatusGate>
            <AuthProvider>
              <ToastProvider>
                <Stack
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: color.bgPage },
                  }}
                >
                  {/* H-04 is a bottom sheet: the screen behind it (Home, Account) stays drawn. */}
                  <Stack.Screen
                    name="locality"
                    options={{
                      presentation: 'transparentModal',
                      animation: 'none',
                      contentStyle: { backgroundColor: 'transparent' },
                    }}
                  />
                  {/* A4: B-04 rises over B-02 as a full-screen modal; B-07 fades in (prompt 62 transitions). */}
                  <Stack.Screen
                    name="boards/[id]/canvas"
                    options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }}
                  />
                  {/* G-17: a canvas by id, full screen. */}
                  <Stack.Screen
                    name="canvases/[id]"
                    options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }}
                  />
                  <Stack.Screen
                    name="boards/[id]/present"
                    options={{ presentation: 'fullScreenModal', animation: 'fade' }}
                  />
                  <Stack.Screen
                    name="boards/shared/[id]/present"
                    options={{ presentation: 'fullScreenModal', animation: 'fade' }}
                  />
                  <Stack.Protected guard={flags.ai}>
                    <Stack.Screen name="ai" />
                  </Stack.Protected>
                </Stack>
                <PushManager />
                <OfflineBanner />
                <SystemNotices />
              </ToastProvider>
            </AuthProvider>
          </AppStatusGate>
        </AppStatusProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });

/**
 * expo-router renders this in place of the root layout and every screen below it when one throws
 * while drawing. Without it a release build closes the app (the build 13 launch crash, 3 Nov).
 */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  return <CrashScreen error={error} onRetry={() => void retry()} />;
}

export default dsn ? Sentry.wrap(RootLayout) : RootLayout;
