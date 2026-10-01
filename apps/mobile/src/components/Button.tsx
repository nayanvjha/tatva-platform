import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space, typography } from '@/theme';
import { Text } from './Text';

/**
 * P1 subset of the Button (06 §12.7): primary and secondary, large, with loading and disabled
 * states and a 44 pt minimum target. The full kit arrives in P2.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  loading?: boolean;
  disabled?: boolean;
  accessibilityHint?: string;
}) {
  const inactive = disabled || loading;
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        primary ? styles.primary : styles.secondary,
        pressed && primary && styles.primaryPressed,
        pressed && { transform: [{ scale: 0.98 }] },
        disabled && styles.disabled,
      ]}
    >
      <View style={styles.row}>
        {loading && (
          <ActivityIndicator
            size="small"
            color={primary ? color.textOnAction : color.textPrimary}
          />
        )}
        <Text
          variant="label"
          style={[
            typography.label,
            {
              color: disabled
                ? color.textDisabled
                : primary
                  ? color.textOnAction
                  : color.textPrimary,
            },
          ]}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: size.buttonLg,
    paddingHorizontal: size.buttonPadLg,
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
  },
  primary: { backgroundColor: color.actionPrimary },
  primaryPressed: { backgroundColor: color.actionPrimaryPressed },
  secondary: {
    backgroundColor: 'transparent',
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  disabled: { backgroundColor: color.bgSubtle, borderColor: color.bgSubtle },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
});
