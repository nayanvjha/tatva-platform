import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { color, elevation, radius, size } from '@/theme';

/**
 * IconButton (06 §12.8): one icon in a 44 × 44 target. Variants plain and on-image; a toggle
 * reports `selected` to assistive technology. The label is always required.
 */
export function IconButton({
  icon: Icon,
  label,
  onPress,
  variant = 'plain',
  iconSize = size.iconLg,
  selected,
  loading = false,
  disabled = false,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  variant?: 'plain' | 'on-image';
  iconSize?: number;
  selected?: boolean;
  loading?: boolean;
  disabled?: boolean;
}) {
  const tint = disabled
    ? color.textDisabled
    : variant === 'on-image'
      ? color.textPrimary
      : color.textSecondary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, busy: loading, selected }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        variant === 'on-image' && styles.onImage,
        pressed && styles.pressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={tint} />
      ) : (
        <Icon
          size={iconSize}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={selected ? color.textPrimary : tint}
        />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    width: size.iconButton,
    height: size.iconButton,
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  onImage: { backgroundColor: color.surfaceRaised, ...elevation.soft },
  pressed: { backgroundColor: color.bgSubtle },
});
