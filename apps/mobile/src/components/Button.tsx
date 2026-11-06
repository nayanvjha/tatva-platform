import type { LucideIcon } from 'lucide-react-native';
import type { Ref } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space, typography } from '@/theme';
import { Text } from './Text';

export type ButtonVariant =
  'primary' | 'secondary' | 'tertiary' | 'destructive' | 'destructive-confirm';

const FILL: Record<ButtonVariant, { bg: string; pressed: string; text: string; border?: string }> =
  {
    primary: {
      bg: color.actionPrimary,
      pressed: color.actionPrimaryPressed,
      text: color.textOnAction,
    },
    secondary: {
      bg: 'transparent',
      pressed: color.surfaceRaised,
      text: color.textPrimary,
      border: color.actionSecondaryBorder,
    },
    tertiary: {
      bg: 'transparent',
      pressed: color.actionTertiaryBgHover,
      text: color.actionTertiaryText,
    },
    destructive: {
      bg: 'transparent',
      pressed: color.destructiveBgSoft,
      text: color.destructiveText,
      border: color.destructiveText,
    },
    'destructive-confirm': {
      bg: color.destructiveBg,
      pressed: color.destructiveBg,
      text: color.textOnAction,
    },
  };

/**
 * Button (06 §12.7). Pill shape; sizes sm 40 (hit area 44), md 48, lg 56. Loading keeps the
 * width and shows a spinner with the present-participle label; disabled shows its reason below.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  size: sz = 'lg',
  icon: Icon,
  trailingIcon: TrailingIcon,
  loading = false,
  loadingLabel,
  disabled = false,
  reason,
  fullWidth = true,
  accessibilityLabel,
  accessibilityHint,
  ref,
  testID,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: LucideIcon;
  /** After the label, e.g. external-link on a button that leaves the app. */
  trailingIcon?: LucideIcon;
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  /** Why the button is disabled, shown under it when the reason is not obvious. */
  reason?: string;
  fullWidth?: boolean;
  /** When the name says more than the label: "Update Tatva, opens the store". */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** For moving focus, e.g. a destructive dialog puts the first focus on Cancel. */
  ref?: Ref<View>;
  testID?: string;
}) {
  const inactive = disabled || loading;
  const fill = FILL[variant];
  const dims = size.button[sz];
  const textColor = disabled ? color.textDisabled : fill.text;
  const labelStyle =
    sz === 'lg'
      ? { ...typography.label, fontSize: typography.bodyLg.fontSize }
      : sz === 'sm'
        ? { ...typography.label, fontSize: typography.small.fontSize }
        : typography.label;
  return (
    <View style={[styles.wrap, fullWidth && styles.full]}>
      <Pressable
        ref={ref}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityHint={accessibilityHint ?? (disabled ? reason : undefined)}
        accessibilityState={{ disabled: inactive, busy: loading }}
        disabled={inactive}
        onPress={onPress}
        hitSlop={sz === 'sm' ? (size.target - dims.height) / 2 : undefined}
        style={({ pressed }) => [
          styles.base,
          { minHeight: dims.height, paddingHorizontal: dims.padX, backgroundColor: fill.bg },
          fill.border ? { borderWidth: size.hairline, borderColor: fill.border } : null,
          pressed && { backgroundColor: fill.pressed, transform: [{ scale: 0.98 }] },
          disabled && styles.disabled,
        ]}
      >
        <View style={styles.row}>
          {loading ? (
            <ActivityIndicator size="small" color={textColor} />
          ) : Icon ? (
            <Icon
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={textColor}
            />
          ) : null}
          <Text style={[labelStyle, styles.label, { color: textColor }]}>
            {loading && loadingLabel ? loadingLabel : label}
          </Text>
          {TrailingIcon && !loading ? (
            <TrailingIcon
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={textColor}
            />
          ) : null}
        </View>
      </Pressable>
      {disabled && reason ? (
        <Text variant="caption" tone="tertiary">
          {reason}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: size.buttonGap },
  full: { alignSelf: 'stretch' },
  base: {
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space[8],
  },
  label: { flexShrink: 1, textAlign: 'center' },
  disabled: { backgroundColor: color.bgSubtle, borderColor: color.bgSubtle },
  row: { flexDirection: 'row', alignItems: 'center', gap: size.buttonGap },
});
