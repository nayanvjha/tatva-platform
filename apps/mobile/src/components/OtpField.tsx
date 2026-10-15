import { CircleAlert, CircleCheck, Clock, Lock, type LucideIcon } from 'lucide-react-native';
import { forwardRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { Text } from './Text';

const LENGTH = 6;

export type OtpState = 'default' | 'verifying' | 'invalid' | 'expired' | 'locked' | 'success';

/** Line and icon per state (kit K.otp). Tries left and countdowns come from the server. */
const MESSAGE: Record<
  OtpState,
  { text?: string; icon?: LucideIcon; tone: 'tertiary' | 'danger' | 'success' }
> = {
  default: { tone: 'tertiary' },
  verifying: { text: 'Checking the code', tone: 'tertiary' },
  invalid: { icon: CircleAlert, tone: 'danger' },
  expired: { text: 'That code has expired.', icon: Clock, tone: 'danger' },
  locked: { text: 'Too many tries.', icon: Lock, tone: 'danger' },
  success: { text: 'Code accepted', icon: CircleCheck, tone: 'success' },
};

/** Cell geometry (kit k-otp): 48 × 52, flexing down to 44 so six cells fit a 360 phone. */
export const OTP_CELL = {
  width: size.otpCell.width,
  minWidth: size.target,
  height: size.otpCell.height,
  gap: space[8],
} as const;

/**
 * OtpField (kit 40.6): one field named "6-digit code", drawn as six boxed cells backed by one
 * hidden input (SMS autofill on both platforms, paste fills every cell). Cells are 48 × 52,
 * radius 14, gap 8 and flex down to 44, so the row needs 304 at the narrowest and fits the
 * 312 column of a 360 phone. States: default, active (current cell), filled, verifying
 * (read-only), invalid, expired, locked (input disabled) and success. The invalid line is the
 * caller's (`message`, with the tries left); the others have the kit's default line.
 */
export const OtpField = forwardRef<
  TextInput,
  {
    value: string;
    onChangeText: (v: string) => void;
    /** Shorthand for state "invalid" (kept for existing screens). */
    invalid?: boolean;
    editable?: boolean;
    state?: OtpState;
    /** Replaces the state's default line, e.g. "You have 3 tries left." or a countdown. */
    message?: string;
    label?: string;
  }
>(function OtpField(
  { value, onChangeText, invalid, editable = true, state: given, message, label = '6-digit code' },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const state: OtpState = given ?? (invalid ? 'invalid' : 'default');
  const locked = state === 'locked';
  const readOnly = state === 'verifying' || state === 'success';
  const canType = editable && !locked && !readOnly;
  const bad = state === 'invalid' || state === 'expired';
  const m = MESSAGE[state];
  const line = message ?? m.text;
  const Icon = m.icon;
  const ink =
    m.tone === 'danger'
      ? color.dangerText
      : m.tone === 'success'
        ? color.successText
        : color.textTertiary;
  return (
    <View style={styles.wrap}>
      <Text variant="small" tone="secondary" style={styles.label}>
        {label}
      </Text>
      <Pressable
        onPress={() => (ref && 'current' in ref ? ref.current?.focus() : undefined)}
        accessible={false}
        style={styles.row}
      >
        {Array.from({ length: LENGTH }, (_, i) => {
          const active = focused && canType && i === Math.min(value.length, LENGTH - 1);
          return (
            <View
              key={i}
              testID={`otp-cell-${i}`}
              style={[
                styles.cell,
                active && styles.active,
                bad && styles.invalid,
                state === 'success' && styles.success,
                state === 'verifying' && styles.readOnly,
                locked && styles.locked,
              ]}
            >
              <Text
                style={[
                  styles.digit,
                  bad && { color: color.dangerText },
                  state === 'success' && { color: color.successText },
                  locked && { color: color.textDisabled },
                ]}
              >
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
          editable={canType}
          autoFocus
          accessibilityLabel={label}
          accessibilityHint={line}
          accessibilityState={{ disabled: !canType, busy: state === 'verifying' }}
          style={styles.hidden}
        />
      </Pressable>
      {line ? (
        <View
          style={styles.message}
          accessibilityLiveRegion="polite"
          accessibilityRole={bad || locked ? 'alert' : undefined}
        >
          {state === 'verifying' ? (
            <ActivityIndicator size="small" color={color.textTertiary} />
          ) : Icon ? (
            <Icon
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={ink}
            />
          ) : null}
          <Text variant="small" style={[styles.messageText, { color: ink }]}>
            {line}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space[8], width: '100%' },
  label: { fontFamily: FONT.textMedium },
  row: {
    flexDirection: 'row',
    gap: OTP_CELL.gap,
    width: '100%',
    maxWidth: OTP_CELL.width * LENGTH + OTP_CELL.gap * (LENGTH - 1),
  },
  cell: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: OTP_CELL.width,
    minWidth: OTP_CELL.minWidth,
    maxWidth: OTP_CELL.width,
    minHeight: OTP_CELL.height,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  active: {
    borderColor: color.borderSelected,
    shadowColor: color.focusHalo,
    shadowOpacity: 1,
    shadowRadius: size.halo,
    shadowOffset: { width: 0, height: 0 },
  },
  invalid: { borderColor: color.borderError },
  success: { borderColor: color.successText },
  readOnly: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
  locked: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
  digit: {
    ...typography.title2,
    fontFamily: FONT.textMedium,
    color: color.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  message: { flexDirection: 'row', gap: space[8], alignItems: 'center' },
  messageText: { flex: 1 },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
});
