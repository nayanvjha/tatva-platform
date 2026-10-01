import { Search, X } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { color, elevation, radius, size, space, typography } from '@/theme';

/** SearchField (06 §12.19): 56 pt pill with search icon, clear button and a searching spinner. */
export function SearchField({
  value,
  onChangeText,
  label,
  placeholder,
  searching = false,
  onSubmit,
}: {
  value: string;
  onChangeText: (v: string) => void;
  label: string;
  placeholder?: string;
  searching?: boolean;
  onSubmit?: () => void;
}) {
  return (
    <View style={styles.field} accessibilityRole="search">
      {searching ? (
        <ActivityIndicator size="small" color={color.textSecondary} />
      ) : (
        <Search
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
      )}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={color.textTertiary}
        accessibilityLabel={label}
        returnKeyType="search"
        onSubmitEditing={onSubmit}
        style={styles.input}
      />
      {value.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => onChangeText('')}
          hitSlop={space[12]}
        >
          <X
            size={size.iconMd}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textSecondary}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    minHeight: size.search,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingHorizontal: space[20],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
    ...elevation.soft,
  },
  input: { ...typography.bodyLg, flex: 1, color: color.textPrimary },
});
