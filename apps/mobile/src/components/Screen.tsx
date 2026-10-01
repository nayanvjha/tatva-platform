import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Text } from './Text';

/**
 * Root-screen frame: safe areas, page background, gutter, and the screen's single title in
 * the body (06 §12.3: root screens put title-1 in the page). Tablets use the phone layout
 * centred with a maximum width (spec §4.1).
 */
export function Screen({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.column}>
          {eyebrow && (
            <Text variant="eyebrow" tone="tertiary">
              {eyebrow}
            </Text>
          )}
          <Text variant="title1" accessibilityRole="header">
            {title}
          </Text>
          <View style={styles.body}>{children}</View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: size.gutter,
    paddingTop: space[24],
    paddingBottom: space[48],
  },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[4] },
  body: { marginTop: space[32], gap: space[24] },
});
