import { checkIdNumber, looksLikeAadhaar, type IdNumberRule } from '@tatva/contracts';
import { Lock } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { NUMBER_FIELD, VERIFICATION_COPY as C } from './copy';

/**
 * What is wrong with a typed ID number, or null. Empty is not a problem here (the submit check
 * names a missing number). A 12-digit value is refused first (D-P7-04), whatever the rule.
 */
export function idNumberProblem(rule: IdNumberRule, value: string): string | null {
  if (!value.trim()) return null;
  if (looksLikeAadhaar(value)) return C.numberAadhaar;
  return checkIdNumber(rule, value) === 'ok' ? null : C.numberFormat;
}

/** Upper case as typed (the main sheet: "Number fields upper-case as typed"). */
export const upperIdNumber = (v: string) => v.toUpperCase();

/**
 * IdNumberField (P-06 business proof): label and placeholder by the document's rule ("GSTIN",
 * "Trade licence number", "Udyam registration number"), upper case as typed, validated on blur
 * and again whenever an error is showing. An Aadhaar-shaped entry is cleared on blur, so
 * nothing from it stays on the phone. The helper carries the lock icon. Once submitted the
 * number is never shown back, not even masked: the `saved` field reads "Saved. Not shown
 * again." and is read-only.
 */
export function IdNumberField({
  rule,
  value,
  onChangeText,
  saved = false,
  disabled = false,
  error: forced,
}: {
  rule: IdNumberRule;
  value: string;
  onChangeText: (v: string) => void;
  saved?: boolean;
  disabled?: boolean;
  /** An error from the submit check or the server; the field's own check shows otherwise. */
  error?: string | null;
}) {
  const field = NUMBER_FIELD[rule];
  const [shown, setShown] = useState<string | null>(null);
  const error = forced ?? shown;
  return (
    <View style={styles.wrap}>
      <TextField
        label={field.label}
        value={saved ? C.numberSaved : value}
        readOnly={saved}
        disabled={disabled}
        placeholder={field.placeholder}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        maxLength={40}
        error={error}
        onChangeText={(v) => {
          const next = upperIdNumber(v);
          onChangeText(next);
          if (shown) setShown(idNumberProblem(rule, next));
        }}
        onBlur={() => {
          const problem = idNumberProblem(rule, value);
          if (problem === C.numberAadhaar) onChangeText('');
          setShown(problem);
        }}
      />
      {error ? null : (
        <View style={styles.helper}>
          <Lock size={size.iconSm} strokeWidth={size.iconStroke} color={color.textTertiary} />
          <Text variant="small" tone="tertiary" style={styles.helperText}>
            {C.numberHelper}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  helper: { flexDirection: 'row', gap: space[8], alignItems: 'flex-start' },
  helperText: { flex: 1 },
});
