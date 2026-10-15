import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Text } from './Text';

/**
 * Full-screen state used before the app can run normally: maintenance (A-23), cannot reach
 * Tatva, and from P3 force update (A-16) and suspended (A-17). A 32 × 2 bronze rule, a Spectral
 * title, one paragraph, one action; the MVP system uses the page ground (no dark theme).
 */
export function StatusScreen({
  title,
  body,
  footnote,
  action,
}: {
  title: string;
  body: string;
  footnote?: string;
  action?: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.content}>
        <View style={styles.rule} />
        <Text variant="display" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="bodyLg" tone="secondary">
          {body}
        </Text>
        {footnote && (
          <Text variant="caption" tone="tertiary">
            {footnote}
          </Text>
        )}
      </View>
      {action && <View style={styles.footer}>{action}</View>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: space[24],
    gap: space[16],
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
  },
  rule: { width: space[32], height: size.indicator, backgroundColor: color.actionPrimary },
  footer: {
    paddingHorizontal: space[24],
    paddingBottom: space[24],
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
  },
});
