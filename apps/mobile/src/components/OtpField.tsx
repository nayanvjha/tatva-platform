import { forwardRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { tokens } from '@tatva/tokens';
import { color, FONT, size, space, typography } from '@/theme';
import { Text } from './Text';

const LENGTH = 6;

/**
 * Six code slots on rules backed by one hidden input (Rapidry pattern): SMS autofill works on
 * both platforms (`oneTimeCode`, `sms-otp`) and paste fills every slot.
 */
export const OtpField = forwardRef<
  TextInput,
  { value: string; onChangeText: (v: string) => void; invalid?: boolean; editable?: boolean }
>(function OtpField({ value, onChangeText, invalid, editable = true }, ref) {
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onPress={() => (ref && 'current' in ref ? ref.current?.focus() : undefined)}
      accessible={false}
      style={styles.row}
    >
      {Array.from({ length: LENGTH }, (_, i) => {
        const active = focused && i === Math.min(value.length, LENGTH - 1);
        return (
          <View
            key={i}
            style={[
              styles.slot,
              value[i] ? styles.filled : null,
              active && styles.active,
              invalid && styles.invalid,
            ]}
          >
            <Text style={[styles.digit, invalid && { color: color.dangerText }]}>
              {value[i] ?? ''}
            </Text>
          </View>
        );
      })}
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(v) => onChangeText(v.replace(/\D/g, '').slice(0, LENGTH))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={LENGTH}
        editable={editable}
        autoFocus
        accessibilityLabel="Six-digit code"
        style={styles.hidden}
      />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space[12] },
  slot: {
    width: tokens.component.otp.cell.width,
    height: tokens.component.otp.cell.height,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderDefault,
  },
  filled: { borderBottomColor: color.textPrimary },
  active: { borderBottomColor: color.actionPrimary, borderBottomWidth: size.indicator },
  invalid: { borderBottomColor: color.dangerText, borderBottomWidth: size.indicator },
  digit: { ...typography.title2, fontFamily: FONT.textMedium, color: color.textPrimary },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
});
