import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { COPY, fmt } from './copy';

export type FilterChipsVariant = 'room' | 'style' | 'search' | 'board_type';
export interface FilterChipItem {
  id: string;
  label: string;
  count?: number;
}

const GROUP: Record<FilterChipsVariant, string> = {
  room: COPY['C01.chips.room'],
  style: COPY['C01.chips.style'],
  search: COPY['C01.chips.search'],
  board_type: COPY['B02.chips.boardType'],
};

/**
 * FilterChips (prompts 60 C-01 and C-03, 61 B-02): one scrolling row, 44 high, only the selected
 * chips filled. Variants name the group for screen readers and carry the rules of each use:
 * rooms (single, chosen by the screen), styles (at most 2), search (areas at most 5) and board
 * item types (a chip with no items is hidden). MB-4 and MB-5 use these variants; there are no
 * separate RoomChips, StyleChips or SearchChips components. Selection is never colour alone:
 * the chip reports `selected` and the filled ground carries the label colour change as well.
 */
export function FilterChips({
  chips,
  selected,
  onToggle,
  variant,
  maxSelected,
  hideZero = false,
  disabled: allDisabled = false,
  wrap = false,
  group,
}: {
  chips: readonly FilterChipItem[];
  selected: readonly string[];
  onToggle: (id: string) => void;
  variant: FilterChipsVariant;
  /** Styles 2, areas 5: the chips left over disable at the cap. Unset means no cap. */
  maxSelected?: number;
  /** Board item types: a chip with a count of zero is not shown. */
  hideZero?: boolean;
  /** Offline: every chip is drawn disabled (C-01 offline; the screen says why once). */
  disabled?: boolean;
  /** Wrap onto lines instead of one scrolling row (the C-03 focus page and filter sheet). */
  wrap?: boolean;
  /** The group's accessible name when the variant's is not right (the Studio categories). */
  group?: string;
}) {
  const groupLabel = group ?? GROUP[variant];
  const full = maxSelected !== undefined && selected.length >= maxSelected;
  const shown = hideZero ? chips.filter((c) => c.count !== 0) : chips;
  const chipViews = shown.map((chip) => {
    const on = selected.includes(chip.id);
    const disabled = allDisabled || (full && !on);
    return (
      <Pressable
        key={chip.id}
        accessibilityRole="button"
        accessibilityLabel={fmt.chipLabel(chip.label, chip.count)}
        accessibilityState={{ selected: on, disabled }}
        disabled={disabled}
        onPress={() => onToggle(chip.id)}
        style={({ pressed }) => [
          styles.chip,
          on && styles.on,
          disabled && styles.disabled,
          pressed && !on && styles.pressed,
        ]}
      >
        <Text
          variant="label"
          style={{
            color: on ? color.selectedText : disabled ? color.textDisabled : color.textSecondary,
          }}
        >
          {fmt.chipLabel(chip.label, chip.count)}
        </Text>
      </Pressable>
    );
  });
  if (wrap) {
    return (
      <View accessibilityLabel={groupLabel} style={styles.wrap}>
        {chipViews}
      </View>
    );
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={groupLabel}
      contentContainerStyle={styles.row}
    >
      {chipViews}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: space[8], paddingHorizontal: size.gutter, alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    minHeight: size.chip,
    minWidth: size.target,
    paddingHorizontal: size.chipPadX,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  on: { backgroundColor: color.selectedBg, borderColor: color.selectedBg },
  disabled: { borderColor: color.borderSubtle },
  pressed: { backgroundColor: color.bgSubtle },
});
