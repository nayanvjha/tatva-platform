import { ChevronDown, MapPin } from 'lucide-react-native';
import { Pressable, StyleSheet } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { ANYWHERE } from './copy';

/**
 * The area pill (H-30): the chosen locality, or "Anywhere in Gurugram", opening the area sheet.
 * Disabled offline and while rate limited, with the reason shown by the screen.
 */
export function AreaPill({
  name,
  onPress,
  disabled = false,
}: {
  name: string | null;
  onPress: () => void;
  disabled?: boolean;
}) {
  const label = name ?? ANYWHERE;
  const tint = disabled ? color.textDisabled : color.textPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Area: ${label}. Change area`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.pill, pressed && styles.pressed, disabled && styles.off]}
    >
      <MapPin size={size.iconSm} strokeWidth={size.iconStroke} absoluteStrokeWidth color={tint} />
      <Text variant="label" numberOfLines={1} style={[styles.text, { color: tint }]}>
        {label}
      </Text>
      <ChevronDown
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={tint}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space[8],
    minHeight: size.chip,
    minWidth: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
    backgroundColor: color.surfaceRaised,
    maxWidth: '100%',
  },
  pressed: { borderColor: color.borderStrong },
  off: { backgroundColor: color.bgSubtle, borderColor: color.bgSubtle },
  text: { flexShrink: 1 },
});
