import { ChevronDown } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space, typography } from '@/theme';
import { Radio } from './Choice';
import { FieldMessage } from './FieldMessage';
import { BottomSheet } from './Overlays';
import { SearchField } from './SearchField';
import { Text } from './Text';

export interface SelectOption {
  value: string;
  label: string;
}

/**
 * Select (06 §12.13): a field that opens a bottom-sheet picker with radio rows; lists longer
 * than 7 options get a search field (16 categories, 26 localities).
 */
export function Select({
  label,
  value,
  options,
  onChange,
  placeholder = 'Choose',
  error,
  optional,
}: {
  label: string;
  value: string | null;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  error?: string | null;
  optional?: boolean;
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
      <Text variant="small" tone="secondary">
        {label}
        {optional ? ' (optional)' : ''}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selected?.label ?? placeholder}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={[styles.field, !!error && styles.error]}
      >
        <Text
          style={[typography.bodyLg, { color: selected ? color.textPrimary : color.textTertiary }]}
        >
          {selected?.label ?? placeholder}
        </Text>
        <ChevronDown
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
      </Pressable>
      {error ? <FieldMessage message={error} /> : null}
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={label}>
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
          <Text variant="body" tone="tertiary">
            No match
          </Text>
        ) : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  field: {
    minHeight: size.field,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: size.fieldPadX,
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
  },
  error: { borderColor: color.borderError },
});
