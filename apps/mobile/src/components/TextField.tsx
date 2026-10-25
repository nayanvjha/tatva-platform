import { CircleCheck, type LucideIcon } from 'lucide-react-native';
import { forwardRef, useId, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { FieldMessage } from './FieldMessage';
import { Text } from './Text';

/** A control inside the field's right edge with a 44 × 44 target (A11Y-13): "Paste", "Clear link". */
export interface FieldAction {
  label: string;
  onPress: () => void;
  /** Icon only: the label becomes the accessible name. */
  icon?: LucideIcon;
}

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'multiline'> {
  label: string;
  helper?: string;
  error?: string | null;
  optional?: boolean;
  prefix?: ReactNode;
  suffix?: ReactNode;
  /** Show a counter when the field has a limit (REQ-MSG, REQ-PRO). */
  maxLength?: number;
  showCounter?: boolean;
  /**
   * Counter wording: "7/60" by default, "55 of 60" where the sheet writes it (A-05), "950 / 1,000"
   * with grouped digits (A-22).
   */
  counterStyle?: 'slash' | 'of' | 'spaced';
  /** TextArea variant: at least 140 high, as the kit draws it. */
  multiline?: boolean;
  /** Read-only: subtle fill, primary text (a value that is set elsewhere). */
  readOnly?: boolean;
  /** Disabled: subtle fill and disabled text; put the reason in `helper`. */
  disabled?: boolean;
  /** Server-side checks: a spinner while validating, a success check and line when accepted. */
  status?: 'validating' | 'success';
  action?: FieldAction;
}

/**
 * TextField and TextArea (06 §12.9, §12.12, kit 40.3 and 40.4): label above in every state,
 * boxed 52 pt field, helper or error beneath with the counter on the same line. Focus: selected
 * border plus halo. Value at body-lg (17) so iOS never zooms. Disabled and read-only differ:
 * read-only keeps the value in primary ink, disabled greys it.
 */
export const TextField = forwardRef<TextInput, TextFieldProps>(function TextField(
  {
    label,
    helper,
    error,
    optional,
    prefix,
    suffix,
    maxLength,
    showCounter,
    counterStyle = 'slash',
    multiline,
    readOnly,
    disabled,
    status,
    action,
    value,
    ...input
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const id = useId();
  const length = typeof value === 'string' ? value.length : 0;
  const off = disabled || input.editable === false;
  const over = !!maxLength && length > maxLength;
  const counter =
    showCounter && maxLength
      ? counterStyle === 'of'
        ? `${length} of ${maxLength}`
        : counterStyle === 'spaced'
          ? `${length.toLocaleString('en-IN')} / ${maxLength.toLocaleString('en-IN')}`
          : `${length}/${maxLength}`
      : null;
  const ActionIcon = action?.icon;
  return (
    <View style={styles.wrap}>
      <Text variant="small" tone="secondary" style={styles.label} nativeID={`${id}-label`}>
        {label}
        {optional ? ' (optional)' : ''}
      </Text>
      <View
        style={[
          styles.field,
          multiline && styles.multiline,
          focused && styles.focused,
          !!error && styles.error,
          readOnly && styles.readOnly,
          off && styles.disabled,
        ]}
      >
        {prefix}
        <TextInput
          ref={ref}
          value={value}
          maxLength={maxLength}
          multiline={multiline}
          editable={!readOnly && !off}
          accessibilityLabel={label}
          accessibilityLabelledBy={`${id}-label`}
          accessibilityHint={error ?? helper}
          accessibilityState={{ disabled: off, busy: status === 'validating' }}
          placeholderTextColor={off ? color.textDisabled : color.textTertiary}
          onFocus={(e) => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          style={[
            styles.input,
            multiline && styles.inputMultiline,
            off && { color: color.textDisabled },
          ]}
          {...input}
        />
        {status === 'validating' ? (
          <ActivityIndicator size="small" color={color.textTertiary} />
        ) : status === 'success' ? (
          <View accessible accessibilityLabel="Accepted">
            <CircleCheck
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.successText}
            />
          </View>
        ) : null}
        {suffix}
        {action ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={action.label}
            disabled={off}
            onPress={action.onPress}
            style={styles.action}
          >
            {ActionIcon ? (
              <ActionIcon
                size={size.iconMd}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={off ? color.textDisabled : color.actionPrimary}
              />
            ) : (
              <Text variant="label" style={{ color: off ? color.textDisabled : color.textLink }}>
                {action.label}
              </Text>
            )}
          </Pressable>
        ) : null}
      </View>
      {error || helper || counter ? (
        <View style={styles.helperRow}>
          <View style={styles.helper}>
            {error ? (
              <FieldMessage message={error} />
            ) : helper ? (
              <Text
                variant="small"
                style={{ color: status === 'success' ? color.successText : color.textTertiary }}
              >
                {helper}
              </Text>
            ) : null}
          </View>
          {counter ? (
            <Text variant="caption" style={[styles.counter, over && styles.counterOver]}>
              {counter}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  label: { fontFamily: FONT.textMedium },
  field: {
    minHeight: size.field,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingHorizontal: space[16],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  multiline: { alignItems: 'flex-start', paddingVertical: space[16], minHeight: size.textArea },
  focused: {
    borderColor: color.borderSelected,
    shadowColor: color.focusHalo,
    shadowOpacity: 1,
    shadowRadius: size.halo,
    shadowOffset: { width: 0, height: 0 },
  },
  error: { borderColor: color.borderError },
  readOnly: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
  disabled: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
  input: { ...typography.bodyLg, flex: 1, color: color.textPrimary, paddingVertical: space[12] },
  inputMultiline: {
    minHeight: size.textArea - space[16] * 2,
    textAlignVertical: 'top',
    paddingVertical: 0,
  },
  action: {
    minWidth: size.target,
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -space[12],
  },
  helperRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space[8] },
  helper: { flex: 1 },
  counter: { color: color.textTertiary, fontVariant: ['tabular-nums'] },
  counterOver: { color: color.dangerText },
});
