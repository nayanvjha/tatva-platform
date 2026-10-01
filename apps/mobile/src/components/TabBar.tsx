import type { LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { color, elevation, FONT, size, space, typography } from '@/theme';

/**
 * BottomNav (06 §12.4): white bar, subtle top edge, soft shadow, labels always visible, and a
 * 2 × 24 bronze indicator above the active icon. Shared by the guest and role tab layouts.
 */
export function TabIcon({ icon: Icon, focused }: { icon: LucideIcon; focused: boolean }) {
  return (
    <View style={styles.iconWrap}>
      <View style={[styles.indicator, focused && styles.indicatorOn]} />
      <Icon
        size={size.iconLg}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={focused ? color.textPrimary : color.textSecondary}
      />
    </View>
  );
}

export function tabBarOptions(insets: EdgeInsets) {
  return {
    headerShown: false,
    tabBarActiveTintColor: color.textPrimary,
    tabBarInactiveTintColor: color.textSecondary,
    tabBarLabelStyle: { ...typography.caption, fontFamily: FONT.textMedium },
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
  iconWrap: { alignItems: 'center', gap: space[4] },
  indicator: {
    width: space[24],
    height: size.indicator,
    borderRadius: size.indicator,
    backgroundColor: 'transparent',
  },
  indicatorOn: { backgroundColor: color.actionPrimary },
});
