import * as Sentry from '@sentry/react-native';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { color, radius, size, space, typography } from '@/theme';

export const CRASH_COPY = {
  title: 'Something went wrong',
  body: 'Tatva hit a problem while showing this screen. Try again, or send us the details below so we can fix it.',
  retry: 'Try again',
  share: 'Send details',
  details: 'Details',
} as const;

/** The first lines of the error, enough to find the cause without the whole stack. */
export function crashDetails(error: Error): string {
  const stack = (error.stack ?? '').split('\n').slice(0, 8).join('\n');
  return [`${error.name}: ${error.message}`, stack].filter(Boolean).join('\n\n');
}

/**
 * The root error boundary's screen. Before it, any error while drawing a screen closed the app on
 * the phone (a release build treats it as fatal). It renders outside every provider, so it uses
 * plain React Native parts only, and it hides the splash screen, which may still be up.
 */
export function CrashScreen({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const details = crashDetails(error);
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => undefined);
    Sentry.captureException(error);
  }, [error]);

  return (
    <View style={styles.page}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          {CRASH_COPY.title}
        </Text>
        <Text style={styles.body}>{CRASH_COPY.body}</Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.primary}>
          <Text style={styles.primaryLabel}>{CRASH_COPY.retry}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => void Share.share({ message: details }).catch(() => undefined)}
          style={styles.secondary}
        >
          <Text style={styles.secondaryLabel}>{CRASH_COPY.share}</Text>
        </Pressable>
        <Text style={styles.label}>{CRASH_COPY.details}</Text>
        <Text selectable style={styles.details}>
          {details}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.bgPage },
  content: { padding: space[24], paddingTop: space[64], gap: space[16] },
  title: { ...typography.title2, color: color.textPrimary },
  body: { ...typography.body, color: color.textSecondary },
  primary: {
    minHeight: size.buttonLg,
    borderRadius: radius.ctl,
    backgroundColor: color.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: { ...typography.label, color: color.bgPage },
  secondary: {
    minHeight: size.buttonLg,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryLabel: { ...typography.label, color: color.textPrimary },
  label: { ...typography.caption, color: color.textSecondary },
  details: { ...typography.small, color: color.textPrimary },
});
