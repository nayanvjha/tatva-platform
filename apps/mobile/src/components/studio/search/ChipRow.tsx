import type { Chip } from '@tatva/contracts';
import { X } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../../Text';
import { STUDIO } from '../copy';

/**
 * ChipRow (ST-03, TC-4b, D-TC-61): the chips a Studio search is using, in the order they were
 * added, as one sideways-scrolling row with "Clear all" at its end. Each chip is one 44 pt control
 * named "{kind}, {label}, remove" (Style, Japandi, remove); pressing it removes the chip. Labels
 * come from Tatva's own word lists, never from what was typed.
 */
export function ChipRow({
  chips,
  onRemove,
  onClearAll,
  disabled = false,
}: {
  chips: readonly Chip[];
  onRemove: (chip: Chip) => void;
  onClearAll: () => void;
  disabled?: boolean;
}) {
  if (chips.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={STUDIO.chipsGroup}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={s.row}
      testID="studio-chip-row"
    >
      {chips.map((c) => (
        <Pressable
          key={`${c.kind}:${c.slug}`}
          accessibilityRole="button"
          accessibilityLabel={STUDIO.chipRemove(STUDIO.chipKind[c.kind], c.label)}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => onRemove(c)}
          style={({ pressed }) => [s.chip, pressed && s.pressed]}
        >
          <Text variant="label" style={s.on}>
            {c.label}
          </Text>
          <X
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.selectedText}
          />
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={STUDIO.clearAll}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onClearAll}
        style={s.clear}
      >
        <Text variant="label" tone="link">
          {STUDIO.clearAll}
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  row: { gap: space[8], paddingHorizontal: size.gutter, alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
    minWidth: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    backgroundColor: color.selectedBg,
    borderWidth: size.hairline,
    borderColor: color.selectedBg,
  },
  on: { color: color.selectedText },
  pressed: { borderColor: color.borderStrong },
  clear: {
    minHeight: size.target,
    minWidth: size.target,
    paddingHorizontal: space[8],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
