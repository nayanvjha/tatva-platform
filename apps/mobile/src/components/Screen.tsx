import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { AppBar, type AppBarProps } from './AppBar';
import { Text } from './Text';
import type { TypeRole } from '@/theme';

/**
 * Root-screen frame: safe areas, the AppBar (root variant by default: wordmark and at most two
 * trailing icons), the page background and gutter, and the screen's single title in the body
 * (06 §12.3: root screens put title-1 in the page). Tablets use the phone layout centred with a
 * maximum width (spec §4.1). Pass `appBar={{ variant: 'back' }}` for a pushed screen, or
 * `appBar={false}` for none.
 */
export function Screen({
  title,
  titleVariant = 'title1',
  eyebrow,
  children,
  appBar = { variant: 'root' },
  banner,
  refreshing,
  onRefresh,
}: {
  title: string;
  /** H-10 sets its greeting in display type (70.1); every other root screen keeps title-1. */
  titleVariant?: Extract<TypeRole, 'display' | 'title1'>;
  eyebrow?: string;
  children: ReactNode;
  appBar?: AppBarProps | false;
  /** Global banner under the app bar (offline, restricted). */
  banner?: ReactNode;
  /** Pull to refresh (H-30). */
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      {appBar ? <AppBar {...appBar} /> : null}
      {banner}
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing ?? false}
              onRefresh={onRefresh}
              tintColor={color.textSecondary}
            />
          ) : undefined
        }
      >
        <View style={styles.column}>
          {eyebrow && (
            <Text variant="eyebrow" tone="tertiary">
              {eyebrow}
            </Text>
          )}
          <Text variant={titleVariant} accessibilityRole="header">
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
    paddingTop: space[16],
    paddingBottom: space[48],
  },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[4] },
  body: { marginTop: space[24], gap: space[24] },
});
