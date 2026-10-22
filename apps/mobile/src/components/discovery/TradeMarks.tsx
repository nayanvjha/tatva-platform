import type { CategoryRef } from '@tatva/contracts';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { monogram, TRADES } from './copy';

/** The first rows show eight trades (H-30); "Show all trades" expands the grid in place. */
export const TRADES_FOLDED = 8;

/**
 * Trade marks (H-30, H-10): 64 circles with the trade monogram and the name under it, four per
 * row. One trade at a time; tapping the selected one clears it. The selected mark uses the fill
 * and the weight, never colour alone. Fewer than nine trades: no expander. A trade with nobody
 * verified is not passed in (GET /taxonomy/categories?listed=true), never drawn disabled.
 */
export function TradeMarks({
  trades,
  selectedId,
  onSelect,
  disabled = false,
}: {
  trades: readonly CategoryRef[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const foldable = trades.length > TRADES_FOLDED;
  const shown = foldable && !open ? trades.slice(0, TRADES_FOLDED) : trades;
  return (
    <View style={styles.wrap}>
      <View style={styles.grid}>
        {shown.map((t) => {
          const on = t.id === selectedId;
          return (
            <Pressable
              key={t.id}
              accessibilityRole="button"
              accessibilityLabel={t.name}
              accessibilityState={{ selected: on, disabled }}
              disabled={disabled}
              onPress={() => onSelect(on ? null : t.id)}
              style={styles.mark}
            >
              <View style={[styles.circle, on && styles.circleOn, disabled && styles.circleOff]}>
                <Text
                  variant="label"
                  style={{
                    color: on
                      ? color.selectedText
                      : disabled
                        ? color.textDisabled
                        : color.textSecondary,
                  }}
                >
                  {monogram(t.name)}
                </Text>
              </View>
              <Text
                variant="caption"
                numberOfLines={2}
                style={[
                  styles.name,
                  on && styles.nameOn,
                  disabled && { color: color.textDisabled },
                ]}
              >
                {t.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {foldable ? (
        <Button
          label={open ? TRADES.showFewer : TRADES.showAll}
          variant="tertiary"
          size="md"
          fullWidth={false}
          disabled={disabled}
          onPress={() => setOpen((v) => !v)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8], alignItems: 'flex-start' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space[16] },
  mark: { width: '25%', alignItems: 'center', gap: space[8], minHeight: size.target },
  circle: {
    width: size.emptyIconCircle,
    height: size.emptyIconCircle,
    borderRadius: size.emptyIconCircle / 2,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleOn: { backgroundColor: color.selectedBg, borderColor: color.selectedBg },
  circleOff: { backgroundColor: color.bgSubtle, borderColor: color.bgSubtle },
  name: { textAlign: 'center', color: color.textSecondary, paddingHorizontal: space[4] },
  nameOn: { color: color.textPrimary, fontWeight: '500' },
});
