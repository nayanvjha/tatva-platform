// Must stay first: installs crypto for request ids before any module can call the API.
import '@/lib/crypto-polyfill';
import { IBMPlexSans_400Regular, IBMPlexSans_500Medium } from '@expo-google-fonts/ibm-plex-sans';
import { Spectral_500Medium } from '@expo-google-fonts/spectral';
import * as Sentry from '@sentry/react-native';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppStatusGate } from '@/components/AppStatusGate';
import { ToastProvider } from '@/components/Overlays';
import { OfflineBanner } from '@/components/States';
import { AppStatusProvider } from '@/lib/app-status';
import { AuthProvider } from '@/lib/auth';
import { color } from '@/theme';

void SplashScreen.preventAutoHideAsync();

const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
if (dsn) {
  // No personal data, no screenshots, no session replay (SRS privacy rules).
  Sentry.init({ dsn, sendDefaultPii: false, attachScreenshot: false, tracesSampleRate: 0 });
}

function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Spectral_500Medium,
    IBMPlexSans_400Regular,
    IBMPlexSans_500Medium,
  });
  const ready = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  return (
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
              />
              <OfflineBanner />
            </ToastProvider>
          </AuthProvider>
        </AppStatusGate>
      </AppStatusProvider>
    </SafeAreaProvider>
  );
}

export default dsn ? Sentry.wrap(RootLayout) : RootLayout;
