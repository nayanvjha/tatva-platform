import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Text } from './Text';

/**
 * StatusScreen (global-states spec): A-15 full screen, A-16 force update and A-23 maintenance.
 * A 32 × 2 bronze rule, a Spectral display title (the single heading), one body-lg paragraph,
 * a caption footnote, 16 apart and 24 from the sides, and one lg action pinned 24 from the
 * bottom. The column is centred and scrolls when large text needs it (A-16 at 200 percent);
 * the action stays pinned. The MVP system uses the page ground (no dark theme).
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
      <ScrollView contentContainerStyle={styles.content}>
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
      </ScrollView>
      {action && <View style={styles.footer}>{action}</View>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: space[24],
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
