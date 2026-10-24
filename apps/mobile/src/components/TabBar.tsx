import type { LucideIcon } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { color, elevation, FONT, size, space, TAB_LABEL_MAX_SCALE, typography } from '@/theme';
import { Badge } from './Display';

/**
 * BottomNav (06 §12.4): white bar, subtle top edge, soft shadow, labels always visible, and a
 * 2 × 24 bronze indicator above the active icon. Shared by the guest and role tab layouts.
 */
export function TabIcon({
  icon: Icon,
  focused,
  badge = 0,
}: {
  icon: LucideIcon;
  focused: boolean;
  /** Messages: conversations with unread for the active role, "9+" above nine (51.12). */
  badge?: number;
}) {
  return (
    <View style={styles.iconWrap}>
      <View style={[styles.indicator, focused && styles.indicatorOn]} />
      <Icon
        size={size.iconLg}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={focused ? color.textPrimary : color.textSecondary}
      />
      {badge > 0 ? (
        <View style={styles.badge} testID="tab-badge">
          <Badge count={badge} cap={9} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Tab label: caption 500, one line, never truncated. It scales with the system text size up to
 * 115 percent (13 becomes 15) and stops (mobile foundations, QA Q33 default); the full label is
 * still the accessible name, and iOS shows it in the Large Content Viewer on long press.
 */
export function TabLabel({ children, focused }: { children: string; focused: boolean }) {
  return (
    <Text
      maxFontSizeMultiplier={TAB_LABEL_MAX_SCALE}
      numberOfLines={1}
      style={[styles.label, { color: focused ? color.textPrimary : color.textSecondary }]}
    >
      {children}
    </Text>
  );
}

export function tabBarOptions(insets: EdgeInsets) {
  return {
    headerShown: false,
    tabBarActiveTintColor: color.textPrimary,
    tabBarInactiveTintColor: color.textSecondary,
    tabBarLabelStyle: { ...typography.caption, fontFamily: FONT.textMedium },
    tabBarLabel: ({ children, focused }: { children: string; focused: boolean }) => (
      <TabLabel focused={focused}>{children}</TabLabel>
    ),
    tabBarStyle: {
      height: size.bottomNav + insets.bottom,
      paddingBottom: insets.bottom,
      paddingTop: space[4],
      backgroundColor: color.surfaceRaised,
      borderTopColor: color.borderSubtle,
      borderTopWidth: size.hairline,
      ...elevation.soft,
    },
    sceneStyle: { backgroundColor: color.bgPage },
  } as const;
}

const styles = StyleSheet.create({
  label: { ...typography.caption, fontFamily: FONT.textMedium },
  iconWrap: { alignItems: 'center', gap: space[4] },
  indicator: {
    width: space[24],
    height: size.indicator,
    borderRadius: size.indicator,
    backgroundColor: 'transparent',
  },
  indicatorOn: { backgroundColor: color.actionPrimary },
  badge: { position: 'absolute', top: space[4], left: '50%', marginLeft: space[8] },
});
