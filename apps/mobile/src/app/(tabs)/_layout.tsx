import { Tabs } from 'expo-router';
import { Compass, UserRound, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, elevation, FONT, size, space, typography } from '@/theme';

/**
 * Guest navigation (06 §12.4): Discover and Sign in. Signed-in homeowners get Home, Discover,
 * Messages, Account and professionals Home, Messages, Portfolio, Account from P3.
 * White floating bar, subtle top edge, soft shadow, 2 × 24 bronze indicator above the
 * active icon, labels always visible.
 */
function TabIcon({ icon: Icon, focused }: { icon: LucideIcon; focused: boolean }) {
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

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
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
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Discover',
          tabBarIcon: ({ focused }) => <TabIcon icon={Compass} focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="sign-in"
        options={{
          title: 'Sign in',
          tabBarIcon: ({ focused }) => <TabIcon icon={UserRound} focused={focused} />,
        }}
      />
    </Tabs>
  );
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
