import { forwardRef, useState } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { FieldMessage } from './FieldMessage';
import { Text } from './Text';

/**
 * The 10-digit national number from anything a person types, pastes or autofills. The country
 * prefix is removed before the number is cut to 10 digits, so "+91 98765 43210", "919876543210",
 * "09876543210" and "0091 98765 43210" all give "9876543210". Typing never strips: a prefix is
 * removed only when the digits are exactly a prefix plus 10 digits.
 */
export function normaliseIndianMobile(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 14 && digits.startsWith('0091')) return digits.slice(4);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
}

/** 5 + 5 grouping as the India-first sheet draws it: "98765 43210". */
export function groupIndianMobile(national: string): string {
  return national.length > 5 ? `${national.slice(0, 5)} ${national.slice(5)}` : national;
}

/**
 * PhoneField (kit 40.5): the boxed TextField anatomy with a fixed "+91" prefix behind a 1 pt
 * rule, a small label above and an optional helper. India only, nothing to pick. The value is
 * the 10-digit national number; the server normalises and validates it again.
 */
export const PhoneField = forwardRef<
  TextInput,
  {
    value: string;
    onChangeText: (v: string) => void;
    invalid?: boolean;
    /** Shown under the field, with the danger edge. */
    error?: string | null;
    helper?: string;
    label?: string;
    disabled?: boolean;
    /** Validate on blur (P-06 references). */
    onBlur?: () => void;
    placeholder?: string;
  } & Pick<TextInputProps, 'onSubmitEditing' | 'editable' | 'autoFocus' | 'testID'>
>(function PhoneField(
  {
    value,
    onChangeText,
    invalid,
    error,
    helper,
    label = 'Mobile number',
    disabled = false,
    editable,
    onBlur,
    placeholder = '98765 43210',
    ...rest
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const off = disabled || editable === false;
  const bad = invalid || !!error;
  return (
    <View style={styles.wrap}>
      <Text variant="small" tone="secondary" style={styles.label}>
        {label}
      </Text>
      <View
        style={[
          styles.field,
          focused && styles.focused,
          bad && styles.invalid,
          off && styles.disabled,
        ]}
      >
        <View style={styles.prefix}>
          <Text style={[styles.prefixText, off && styles.inkOff]}>+91</Text>
        </View>
        <TextInput
          ref={ref}
          value={groupIndianMobile(value)}
          onChangeText={(v) => onChangeText(normaliseIndianMobile(v))}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          editable={!off}
          placeholder={placeholder}
          placeholderTextColor={off ? color.textDisabled : color.textTertiary}
          accessibilityLabel={`${label}, India +91`}
          accessibilityHint={error ?? helper}
          accessibilityState={{ disabled: off }}
          returnKeyType="next"
          style={[styles.input, off && styles.inkOff]}
          {...rest}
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
});

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  label: { fontFamily: FONT.textMedium },
  field: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: space[12],
    minHeight: size.field,
    paddingHorizontal: space[16],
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
  invalid: { borderColor: color.borderError },
  disabled: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
  prefix: {
    justifyContent: 'center',
    paddingRight: space[12],
    borderRightWidth: size.hairline,
    borderRightColor: color.borderSubtle,
  },
  prefixText: { ...typography.bodyLg, color: color.textPrimary, fontVariant: ['tabular-nums'] },
  inkOff: { color: color.textDisabled },
  input: {
    ...typography.bodyLg,
    flex: 1,
    color: color.textPrimary,
    paddingVertical: space[12],
    fontVariant: ['tabular-nums'],
  },
});
