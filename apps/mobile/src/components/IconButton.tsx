import type { LucideIcon } from 'lucide-react-native';
import type { Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { color, elevation, radius, size } from '@/theme';
import { Badge } from './Display';

export type IconButtonVariant = 'plain' | 'on-image' | 'filled' | 'outline';

/**
 * IconButton (06 §12.8, kit 40.2): one icon in a 44 × 44 target and always a name. Variants:
 * plain, on-image (white circle over a photograph), filled (bronze, the send control) and
 * outline (Stepper buttons). A toggle reports `selected` and switches to the soft bronze fill,
 * so the state is never icon colour alone. `badge` puts a count on the button (bell, cart);
 * the label must carry the count too, e.g. "Notifications, 3 unread".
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
  badge,
  badgeCap,
  ref,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  variant?: IconButtonVariant;
  iconSize?: number;
  selected?: boolean;
  loading?: boolean;
  disabled?: boolean;
  badge?: number;
  /** Above this the badge reads "{cap}+" (cart: 9, D-70-6). */
  badgeCap?: number;
  ref?: Ref<View>;
}) {
  const filled = variant === 'filled';
  const boxed = filled || variant === 'outline';
  const tint = disabled
    ? color.textDisabled
    : filled
      ? color.textOnAction
      : variant === 'plain' && !selected
        ? color.textSecondary
        : color.textPrimary;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading, busy: loading, selected }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        variant === 'on-image' && styles.onImage,
        filled && styles.filled,
        variant === 'outline' && styles.outline,
        selected && styles.toggled,
        pressed && (filled ? styles.filledPressed : styles.pressed),
        disabled && boxed && styles.boxedDisabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={tint} />
      ) : (
        <Icon size={iconSize} strokeWidth={size.iconStroke} absoluteStrokeWidth color={tint} />
      )}
      {badge ? (
        <View style={styles.badge} pointerEvents="none">
          <Badge count={badge} cap={badgeCap} />
        </View>
      ) : null}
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
  filled: { backgroundColor: color.actionPrimary },
  filledPressed: { backgroundColor: color.actionPrimaryPressed },
  outline: {
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  toggled: { backgroundColor: color.surfaceSelected },
  pressed: { backgroundColor: color.bgSubtle },
  boxedDisabled: { backgroundColor: color.bgSubtle, borderColor: color.bgSubtle },
  badge: { position: 'absolute', top: size.hairline * 2, right: 0 },
});
