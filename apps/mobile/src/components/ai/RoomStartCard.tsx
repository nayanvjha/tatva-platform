import { Camera, ChevronRight, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { START } from './room-copy';

/**
 * AI-01 start card "Start from a room photo" (sheet B01 `start`): the hub's one primary card, a
 * control border with a bronze chevron. Offline and paused keep the card and say why in words
 * ("Needs a connection", "Paused for now"), never by fading it alone.
 */
export function RoomStartCard({
  onPress,
  disabledReason,
  title = START.title,
  sub = START.sub,
  icon: Icon = Camera,
  testID = 'ai-start-room-photo',
}: {
  onPress: () => void;
  /** Set while offline or paused: the card cannot start and its second line says why. */
  disabledReason?: string | null;
  /** TB-3: the same card starts a brief ("Start from a brief"). */
  title?: string;
  sub?: string;
  icon?: LucideIcon;
  testID?: string;
}) {
  const disabled = !!disabledReason;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${disabledReason ?? sub}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && !disabled && styles.pressed]}
    >
      <View style={styles.icon}>
        <Icon
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={disabled ? color.textTertiary : color.textPrimary}
        />
      </View>
      <View style={styles.text}>
        <Text variant="label">{title}</Text>
        <Text variant="small" tone="secondary">
          {disabledReason ?? sub}
        </Text>
      </View>
      <ChevronRight
        size={size.iconMd}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={disabled ? color.textTertiary : color.textLink}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.target,
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  pressed: { backgroundColor: color.bgSunken },
  icon: { width: size.iconMd, alignItems: 'center' },
  text: { flex: 1, gap: space[4] },
});
