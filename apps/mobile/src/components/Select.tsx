import { ChevronDown } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, FONT, radius, size, space, typography } from '@/theme';
import { Button } from './Button';
import { Radio } from './Choice';
import { FieldMessage } from './FieldMessage';
import { BottomSheet } from './Overlays';
import { SearchField } from './SearchField';
import { Skeleton } from './States';
import { Text } from './Text';

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * Select (06 §12.13, kit 40.7): a field that opens a bottom-sheet picker with radio rows; lists
 * longer than 7 options get a search field (16 categories, 26 localities). The field keeps its
 * focus edge while the sheet is open. Disabled says why in `helper`. The sheet shows skeleton
 * rows while `loading`, "No match" with a hint, or a load error with Try again (secondary).
 */
export function Select({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose',
  error,
  optional,
  helper,
  disabled = false,
  loading = false,
  loadError,
  noMatchHint,
}: {
  label: string;
  value: string | null;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  error?: string | null;
  optional?: boolean;
  helper?: string;
  disabled?: boolean;
  loading?: boolean;
  loadError?: { title: string; message: string; code?: string; onRetry: () => void } | null;
  noMatchHint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, query]);

  return (
    <View style={styles.wrap}>
      <Text variant="small" tone="secondary" style={styles.label}>
        {label}
        {optional ? ' (optional)' : ''}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? placeholder}`}
        accessibilityHint={disabled ? helper : undefined}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => setOpen(true)}
        style={[
          styles.field,
          open && styles.focused,
          !!error && styles.error,
          disabled && styles.disabled,
        ]}
      >
        <Text
          style={[
            typography.bodyLg,
            styles.value,
            {
              color: disabled
                ? color.textDisabled
                : selected
                  ? color.textPrimary
                  : color.textTertiary,
            },
          ]}
          numberOfLines={1}
        >
          {selected?.label ?? placeholder}
        </Text>
        <ChevronDown
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={disabled ? color.textDisabled : color.textTertiary}
        />
      </Pressable>
      {error ? (
        <FieldMessage message={error} />
      ) : helper ? (
        <Text variant="small" tone="tertiary">
          {helper}
        </Text>
      ) : null}
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={label}>
        {loadError ? (
          <View style={styles.sheetState}>
            <Text variant="label">{loadError.title}</Text>
            <Text variant="small" tone="secondary">
              {loadError.message}
            </Text>
            <Button
              label="Try again"
              variant="secondary"
              size="md"
              fullWidth={false}
              onPress={loadError.onRetry}
            />
            {loadError.code ? (
              <Text variant="caption" tone="tertiary">
                Code: {loadError.code}
              </Text>
            ) : null}
          </View>
        ) : loading ? (
          <View>
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} preset="row" />
            ))}
          </View>
        ) : (
          <>
            {options.length > 7 ? (
              <SearchField
                value={query}
                onChangeText={setQuery}
                label={`Search ${label.toLowerCase()}`}
              />
            ) : null}
            <View accessibilityRole="radiogroup">
              {filtered.map((o) => (
                <Radio
                  key={o.value}
                  label={o.label}
                  selected={o.value === value}
                  onSelect={() => {
                    onChange(o.value);
                    setOpen(false);
                    setQuery('');
                  }}
                />
              ))}
            </View>
            {filtered.length === 0 ? (
              <View style={styles.sheetState}>
                <Text variant="label">No match</Text>
                {noMatchHint ? (
                  <Text variant="small" tone="secondary">
                    {noMatchHint}
                  </Text>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  label: { fontFamily: FONT.textMedium },
  field: {
    minHeight: size.field,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[12],
    paddingHorizontal: space[16],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  value: { flex: 1 },
  focused: {
    borderColor: color.borderSelected,
    shadowColor: color.focusHalo,
    shadowOpacity: 1,
    shadowRadius: size.halo,
    shadowOffset: { width: 0, height: 0 },
  },
  error: { borderColor: color.borderError },
  disabled: { backgroundColor: color.bgSubtle, borderColor: color.borderDefault },
  sheetState: { gap: space[8], paddingVertical: space[24], alignItems: 'flex-start' },
});
