import { forwardRef, useId, useState, type ReactNode } from 'react';
import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { FieldMessage } from './FieldMessage';
import { Text } from './Text';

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
  /** TextArea variant: at least 4 rows. */
  multiline?: boolean;
  readOnly?: boolean;
}

/**
 * TextField and TextArea (06 §12.9, §12.12): visible label, boxed 52 pt field, helper or error
 * beneath. Focus: selected border plus halo. Value at body-lg (17) so iOS never zooms.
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
    multiline,
    readOnly,
    value,
    ...input
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const id = useId();
  const length = typeof value === 'string' ? value.length : 0;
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
        ]}
      >
        {prefix}
        <TextInput
          ref={ref}
          value={value}
          maxLength={maxLength}
          multiline={multiline}
          editable={!readOnly && input.editable !== false}
          accessibilityLabel={label}
          accessibilityLabelledBy={`${id}-label`}
          accessibilityHint={error ?? helper}
          accessibilityState={{ disabled: readOnly || input.editable === false }}
          placeholderTextColor={color.textTertiary}
          onFocus={(e) => {
            setFocused(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            input.onBlur?.(e);
          }}
          style={[styles.input, multiline && styles.inputMultiline]}
          {...input}
        />
        {suffix}
      </View>
      {error ? (
        <FieldMessage message={error} />
      ) : helper || (showCounter && maxLength) ? (
        <View style={styles.helperRow}>
          <Text variant="small" tone="tertiary" style={styles.helper}>
            {helper ?? ''}
          </Text>
          {showCounter && maxLength ? (
            <Text variant="caption" tone="tertiary">
              {length}/{maxLength}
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
    gap: space[8],
    paddingHorizontal: size.fieldPadX,
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  multiline: { alignItems: 'flex-start', paddingVertical: space[12] },
  focused: {
    borderColor: color.borderSelected,
    shadowColor: color.focusHalo,
    shadowOpacity: 1,
    shadowRadius: size.halo,
    shadowOffset: { width: 0, height: 0 },
  },
  error: { borderColor: color.borderError },
  readOnly: { backgroundColor: color.bgSubtle },
  input: { ...typography.bodyLg, flex: 1, color: color.textPrimary, paddingVertical: space[12] },
  inputMultiline: {
    minHeight: typography.body.lineHeight * 4,
    textAlignVertical: 'top',
    paddingVertical: 0,
  },
  helperRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space[8] },
  helper: { flex: 1 },
});
