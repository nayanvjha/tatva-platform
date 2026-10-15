import { Minus, Plus } from 'lucide-react-native';
import { useId, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { FieldMessage } from './FieldMessage';
import { IconButton } from './IconButton';
import { Text } from './Text';

/**
 * Stepper (kit 40.47): a small whole number by tap or by typing. Minus and plus are outline
 * IconButtons named "Decrease {noun}" and "Increase {noun}", disabled at the ends of the range;
 * the value box is 88 × 52, radius 14, number pad, centred and tabular. A typed value outside
 * the range is reported as it is (`onChange`) so the screen can show the range error; an empty
 * box reports null. Never for product quantities.
 */
export function Stepper({
  label,
  value,
  onChange,
  min = 0,
  max = 99,
  noun,
  helper,
  error,
  disabled = false,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  min?: number;
  max?: number;
  /** What the number counts, for the button names: "years" gives "Decrease years". */
  noun: string;
  helper?: string;
  error?: string | null;
  /** Put the reason in `helper`. */
  disabled?: boolean;
}) {
  const id = useId();
  const [focused, setFocused] = useState(false);
  const current = value ?? min;
  const step = (delta: number) => onChange(Math.min(max, Math.max(min, current + delta)));
  return (
    <View style={styles.wrap}>
      <Text variant="small" tone="secondary" style={styles.label} nativeID={`${id}-label`}>
        {label}
      </Text>
      <View style={styles.row}>
        <IconButton
          icon={Minus}
          label={`Decrease ${noun}`}
          variant="outline"
          iconSize={size.iconMd}
          disabled={disabled || (value ?? min) <= min}
          onPress={() => step(-1)}
        />
        <TextInput
          value={value === null ? '' : String(value)}
          onChangeText={(t) => {
            const digits = t.replace(/\D/g, '');
            onChange(digits === '' ? null : Number(digits));
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          maxLength={String(max).length + 1}
          editable={!disabled}
          accessibilityLabel={label}
          accessibilityLabelledBy={`${id}-label`}
          accessibilityHint={error ?? helper}
          accessibilityState={{ disabled }}
          style={[
            styles.value,
            focused && styles.focused,
            !!error && styles.error,
            disabled && styles.disabled,
          ]}
        />
        <IconButton
          icon={Plus}
          label={`Increase ${noun}`}
          variant="outline"
          iconSize={size.iconMd}
          disabled={disabled || (value ?? min) >= max}
          onPress={() => step(1)}
        />
      </View>
      {error ? (
        <FieldMessage message={error} />
      ) : helper ? (
        <Text variant="small" tone="tertiary">
          {helper}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8], alignItems: 'flex-start' },
  label: { fontFamily: FONT.textMedium },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  value: {
    ...typography.bodyLg,
    width: size.stepperValue,
    minHeight: size.field,
    textAlign: 'center',
    color: color.textPrimary,
    fontVariant: ['tabular-nums'],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  focused: {
    borderColor: color.borderSelected,
    shadowColor: color.focusHalo,
    shadowOpacity: 1,
    shadowRadius: size.halo,
    shadowOffset: { width: 0, height: 0 },
  },
  error: { borderColor: color.borderError },
  disabled: {
    backgroundColor: color.bgSubtle,
    borderColor: color.borderDefault,
    color: color.textDisabled,
  },
});
