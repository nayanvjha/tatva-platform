import {
  BrandMark,
  DRAWN_ICON_NAMES,
  ICON_NAMES,
  Icon,
  iconPhase,
  isFillable,
} from '@tatva/icons/native';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { color, size, space } from '@/theme';

/**
 * G-02 icon gallery for the dev kit: every registry name at 24 and 16 with its phase ("Tatva"
 * drawing or "Legacy" Lucide stand-in), the filled variant where a name has one, and the brand marks.
 */
export function IconGallery() {
  return (
    <View style={styles.wrap} testID="kit-icons">
      <Text variant="small" tone="secondary">
        {ICON_NAMES.length} names: {DRAWN_ICON_NAMES.length} Tatva drawings,{' '}
        {ICON_NAMES.length - DRAWN_ICON_NAMES.length} legacy glyphs.
      </Text>
      <View style={styles.brand}>
        <BrandMark kind="wordmark" height={space[24]} />
        <BrandMark kind="symbol" height={space[24]} />
      </View>
      <View style={styles.grid}>
        {ICON_NAMES.map((name) => {
          const tatva = iconPhase(name) === 'tatva';
          return (
            <View key={name} style={styles.cell} testID={`kit-icon-${name}`}>
              <View style={styles.samples}>
                <Icon name={name} size={24} color={color.textPrimary} />
                <Icon name={name} size={16} color={color.textPrimary} />
                {isFillable(name) ? (
                  <Icon name={name} size={24} filled color={color.textPrimary} />
                ) : null}
              </View>
              <Text variant="caption">{name}</Text>
              <Text variant="caption" tone={tatva ? 'primary' : 'tertiary'}>
                {tatva ? 'Tatva' : 'Legacy'}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12] },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space[16] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  cell: {
    width: space[96],
    gap: space[4],
    padding: space[8],
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  samples: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
});
