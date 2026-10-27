import { X } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { IconButton } from '../IconButton';
import { Text } from '../Text';
import { COPY, fmt } from './copy';
import { normaliseHex } from './colour';

const DEFAULT_SIDE = space[80] + space[16];

/**
 * SwatchChip (component 69.17, prompt 61 B-02): a colour held on a board, as a square with its
 * name below and its value in tabular caption. The fill is the person's colour, the one place a
 * non-token colour may appear, and it always carries a hairline so a pale colour does not vanish
 * on ivory. Never a colour without a name; never colour alone (the label names it). `selected`
 * draws the bronze ring; `onRemove` adds a 44 remove control.
 */
export function SwatchChip({
  hex,
  name,
  side = DEFAULT_SIDE,
  selected = false,
  onPress,
  onRemove,
}: {
  hex: string;
  name: string;
  /** Side of the square in points: 96 as a board item, a grid column width in B-02. */
  side?: number;
  selected?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
}) {
  const value = normaliseHex(hex);
  return (
    <View style={{ width: side }}>
      <Pressable
        accessibilityRole={onPress ? 'button' : 'text'}
        accessibilityLabel={fmt.swatchLabel(name, value ?? hex)}
        accessibilityState={{ selected }}
        disabled={!onPress}
        onPress={onPress}
        style={[
          styles.square,
          { width: side, height: side, backgroundColor: value ?? color.bgSunken },
          selected && styles.selected,
        ]}
      />
      <Text variant="caption" numberOfLines={2} style={styles.name}>
        {name}
      </Text>
      <Text variant="caption" tone="tertiary" style={styles.hex}>
        {(value ?? hex).toUpperCase()}
      </Text>
      {onRemove ? (
        <View style={styles.remove} pointerEvents="box-none">
          <IconButton
            icon={X}
            variant="on-image"
            label={COPY['B02.swatch.remove']}
            iconSize={size.iconMd}
            onPress={onRemove}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  square: {
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  selected: { borderWidth: size.focus, borderColor: color.borderSelected },
  name: { paddingTop: space[4] },
  hex: { fontVariant: ['tabular-nums'] },
  remove: { position: 'absolute', top: 0, right: 0 },
});
