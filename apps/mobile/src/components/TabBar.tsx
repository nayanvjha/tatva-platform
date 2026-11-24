import type { Tabs } from 'expo-router';
import { Icon, isFillable, type IconName } from '@tatva/icons/native';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import type { EdgeInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import {
  color,
  elevation,
  FONT,
  motion,
  radius,
  size,
  space,
  TAB_LABEL_MAX_SCALE,
  typography,
} from '@/theme';
import { Badge } from './Display';

type BarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * Tab icon inside the floating bar. The selected capsule behind the item marks the active tab,
 * so the icon darkens (D-TB-03) and, for a name with a filled drawing, fills (G-02, icon spec
 * section 6: never colour alone).
 */
export function TabIcon({
  icon,
  focused,
  badge = 0,
}: {
  icon: IconName;
  focused: boolean;
  /** Messages: conversations with unread for the active role, "9+" above nine (51.12). */
  badge?: number;
}) {
  return (
    <View style={styles.iconWrap}>
      {isFillable(icon) ? (
        <Icon
          name={icon}
          filled={focused}
          size={size.iconLg}
          color={focused ? color.textPrimary : color.textSecondary}
        />
      ) : (
        <Icon
          name={icon}
          size={size.iconLg}
          color={focused ? color.textPrimary : color.textSecondary}
        />
      )}
      {badge > 0 ? (
        <View style={styles.badge} testID="tab-badge">
          <Badge count={badge} cap={9} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Tab label: caption 500, one line. It scales with the system text size up to 115 percent (13
 * becomes 15) and stops (mobile foundations, QA Q33 default); on the narrowest phones it shrinks
 * a little to fit its slot rather than truncate. The full label is still the accessible name.
 */
export function TabLabel({ children, focused }: { children: string; focused: boolean }) {
  return (
    <Text
      maxFontSizeMultiplier={TAB_LABEL_MAX_SCALE}
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.85}
      style={[styles.label, { color: focused ? color.textPrimary : color.textSecondary }]}
    >
      {children}
    </Text>
  );
}

/** expo-router marks a tab hidden with `href: null` as `display: 'none'` (TabsClient). */
function hidden(style: unknown): boolean {
  return (StyleSheet.flatten(style as ViewStyle) as ViewStyle | undefined)?.display === 'none';
}

/**
 * Floating bottom bar (D-TB-01): a white pill inset from the screen edges on the page ground,
 * above the home indicator, with a soft brand capsule that slides to the selected tab (D-TB-03).
 * The bar takes its own space at the bottom of the layout, so no screen content sits behind it.
 * Routes, badges and hidden tabs come from the Tabs screens; this only draws them.
 */
export function FloatingTabBar({ state, descriptors, navigation, insets }: BarProps) {
  const reduce = useReducedMotion();
  const routes = state.routes.filter((r) => !hidden(descriptors[r.key]?.options.tabBarItemStyle));
  const active = routes.findIndex((r) => r.key === state.routes[state.index]?.key);
  const [width, setWidth] = useState(0);
  const slot = routes.length > 0 ? width / routes.length : 0;
  const [x] = useState(() => new Animated.Value(0));
  const placed = useRef(false);

  useEffect(() => {
    if (slot === 0 || active < 0) return;
    const to = active * slot;
    // The first placement and reduced motion jump; a tab change slides (motion.page).
    if (!placed.current || reduce) {
      x.setValue(to);
      placed.current = true;
      return;
    }
    Animated.timing(x, {
      toValue: to,
      duration: motion.page,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [active, slot, reduce, x]);

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  return (
    <View style={[styles.host, { paddingBottom: Math.max(insets.bottom - space[8], space[12]) }]}>
      <View style={styles.pill}>
        <View style={styles.row} onLayout={onLayout}>
          {slot > 0 && active >= 0 ? (
            <Animated.View
              pointerEvents="none"
              testID="tab-capsule"
              style={[styles.capsule, { width: slot, transform: [{ translateX: x }] }]}
            />
          ) : null}
          {routes.map((route) => {
            const { options } = descriptors[route.key]!;
            const focused = state.routes[state.index]?.key === route.key;
            const title = typeof options.title === 'string' ? options.title : route.name;
            const onPress = () => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented)
                navigation.navigate(route.name, route.params);
            };
            const onLongPress = () => navigation.emit({ type: 'tabLongPress', target: route.key });
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityLabel={options.tabBarAccessibilityLabel ?? title}
                accessibilityState={{ selected: focused }}
                testID={options.tabBarButtonTestID}
                onPress={onPress}
                onLongPress={onLongPress}
                style={({ pressed }) => [styles.item, pressed && styles.pressed]}
              >
                {options.tabBarIcon?.({
                  focused,
                  color: focused ? color.textPrimary : color.textSecondary,
                  size: size.iconLg,
                })}
                <TabLabel focused={focused}>{title}</TabLabel>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export function tabBarOptions() {
  return {
    headerShown: false,
    sceneStyle: { backgroundColor: color.bgPage },
  } as const;
}

/** For callers that place things above the bar: the bar's full height at these insets. */
export function tabBarHeight(insets: EdgeInsets): number {
  return space[8] + size.bottomNav + Math.max(insets.bottom - space[8], space[12]);
}

const styles = StyleSheet.create({
  host: {
    backgroundColor: color.bgPage,
    paddingHorizontal: space[16],
    paddingTop: space[8],
  },
  pill: {
    height: size.bottomNav,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    padding: space[4],
    ...elevation.soft,
  },
  row: { flex: 1, flexDirection: 'row' },
  capsule: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceSelected,
  },
  item: {
    flex: 1,
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[2],
    paddingHorizontal: space[2],
  },
  pressed: { opacity: 0.6 },
  label: { ...typography.caption, fontFamily: FONT.textMedium },
  iconWrap: { alignItems: 'center' },
  badge: { position: 'absolute', top: -space[4], left: '50%', marginLeft: space[8] },
});
