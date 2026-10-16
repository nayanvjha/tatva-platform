import { Bell } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';

/**
 * Placeholder for M-06 Notifications (P11), reached from the A-09 bell. Nothing sends
 * notifications before P11, so the list is the designed empty state "You're all caught up."
 * (notifications sheet) with no count on the bell.
 */
export default function NotificationsScreen() {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" title="Notifications" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.empty}>
          <View
            style={styles.icon}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Bell
              size={size.iconLg}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textSecondary}
            />
          </View>
          <Text variant="title2" accessibilityRole="header">
            You&apos;re all caught up.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: { flexGrow: 1, paddingHorizontal: size.gutter, paddingTop: space[24] },
  empty: { gap: space[16], alignItems: 'flex-start' },
  icon: {
    width: size.emptyIconCircle,
    height: size.emptyIconCircle,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
