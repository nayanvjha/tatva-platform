import { Info } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { IconButton } from '../IconButton';
import { Text } from '../Text';
import { COPY, fmt } from './copy';
import { normaliseHex } from './colour';

export interface PaletteColour {
  hex: string;
  /** Share of the board's pixels; the strip keeps the server order, which is by weight. */
  weight: number;
  /** The colour family name ("Warm beige"); the strip reads it with the value when present. */
  name?: string;
}

const MAX_COLOURS = 8;
const MIN_COLOURS = 3;
const SWATCH = space[32];
/** A swatch is 32 square; the hit area is lifted to the 44 target without moving the layout. */
const SLOP = (size.target - SWATCH) / 2;

/**
 * PaletteStrip (prompt 61 B-02): up to 8 approximate colours taken from the photos and swatches
 * of a board, in a thin ruled band under the title. Fewer than 3 colours hides the strip;
 * `loading` draws eight empty outlines until the colours arrive. A pale colour keeps a hairline
 * so it reads against ivory. The fill is data, not a design token (component 69.17). Never
 * labelled AI: the colours are measured, not generated.
 */
export function PaletteStrip({
  colours,
  loading = false,
  onPress,
  onInfo,
}: {
  colours: readonly PaletteColour[];
  loading?: boolean;
  onPress?: (hex: string) => void;
  /** The `info` button that explains where the colours come from (B-02 opens a sheet). */
  onInfo?: () => void;
}) {
  const named = colours
    .map((c) => ({ hex: normaliseHex(c.hex), name: c.name }))
    .filter((c): c is { hex: string; name: string | undefined } => c.hex !== null)
    .slice(0, MAX_COLOURS);
  const valid = named.map((c) => c.hex);
  const nameOf = (hex: string) => named.find((c) => c.hex === hex)?.name;
  if (!loading && valid.length < MIN_COLOURS) return null;
  return (
    <View style={styles.root} testID="palette-strip">
      <View style={styles.head}>
        <Text variant="eyebrow" tone="tertiary" accessibilityRole="header" style={styles.flex}>
          {COPY['B02.palette.eyebrow']}
        </Text>
        {onInfo ? (
          <IconButton
            icon={Info}
            label={COPY['B02.palette.info']}
            onPress={onInfo}
            iconSize={size.iconMd}
          />
        ) : null}
      </View>
      <View style={styles.row} accessibilityState={{ busy: loading }}>
        {loading
          ? Array.from({ length: MAX_COLOURS }, (_, i) => (
              <View key={i} style={[styles.swatch, styles.outline]} testID="palette-loading" />
            ))
          : valid.map((hex) => (
              <Pressable
                key={hex}
                accessibilityRole={onPress ? 'button' : 'text'}
                accessibilityLabel={
                  nameOf(hex) ? fmt.swatchLabel(nameOf(hex)!, hex) : fmt.colourLabel(hex)
                }
                disabled={!onPress}
                hitSlop={SLOP}
                onPress={() => onPress?.(hex)}
                style={[styles.swatch, { backgroundColor: hex }]}
              />
            ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: size.gutter,
    paddingVertical: space[12],
    gap: space[4],
    borderTopWidth: size.hairline,
    borderBottomWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: size.target },
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: space[4], flexWrap: 'wrap' },
  swatch: {
    width: SWATCH,
    height: SWATCH,
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  outline: { backgroundColor: color.bgSunken },
});
