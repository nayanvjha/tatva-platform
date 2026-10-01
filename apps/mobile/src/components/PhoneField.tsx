import { forwardRef } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { color, FONT, size, space, typography } from '@/theme';
import { Text } from './Text';

/**
 * Indian mobile number on a rule with a fixed +91 prefix (A-03). The value is the 10-digit
 * national number; the server normalises and validates it again.
 */
export const PhoneField = forwardRef<
  TextInput,
  { value: string; onChangeText: (v: string) => void; invalid?: boolean } & Pick<
    TextInputProps,
    'onSubmitEditing' | 'editable'
  >
>(function PhoneField({ value, onChangeText, invalid, ...rest }, ref) {
  return (
    <View style={styles.wrap}>
      <Text variant="eyebrow" tone="tertiary" nativeID="phone-label">
        Mobile number
      </Text>
      <View style={[styles.field, invalid && styles.invalid]}>
        <Text style={styles.prefix}>+91</Text>
        <View style={styles.divider} />
        <TextInput
          ref={ref}
          value={value}
          onChangeText={(v) => onChangeText(v.replace(/\D/g, '').slice(0, 10))}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel-national"
          maxLength={10}
          placeholder="98765 43210"
          placeholderTextColor={color.textTertiary}
          accessibilityLabel="Mobile number"
          accessibilityLabelledBy="phone-label"
          returnKeyType="next"
          style={styles.input}
          {...rest}
        />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.target + space[8],
    borderBottomWidth: size.indicator,
    borderBottomColor: color.textPrimary,
  },
  invalid: { borderBottomColor: color.dangerText },
  prefix: { ...typography.title3, color: color.textPrimary },
  divider: { width: size.hairline, height: space[20], backgroundColor: color.borderDefault },
  input: {
    ...typography.title3,
    fontFamily: FONT.textMedium,
    flex: 1,
    color: color.textPrimary,
    paddingVertical: space[8],
  },
});
