import { Icon } from '@tatva/icons/native';
import { Image, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import type { MaterialSampleMatch } from './material-samples';

/** The label every material sample carries (D-T2-06). */
export const MATERIAL_SAMPLE_LABEL = 'Illustrative sample, made with Tatva AI';

/** Read aloud for one sample: the material, then the label. */
export const materialSampleA11y = (name: string) => `${name} sample. ${MATERIAL_SAMPLE_LABEL}.`;

/**
 * One shared material sample (T2 materials): the bundled texture swatch for a material card,
 * square, with the small AI icon and "Illustrative sample, made with Tatva AI" under it. `side` is the
 * picture's width and height. It is a picture of the material in general, never the exact item.
 */
export function MaterialSample({
  match,
  side = 56,
  testID = 'material-sample',
}: {
  match: MaterialSampleMatch;
  side?: number;
  testID?: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={materialSampleA11y(match.card.name)}
      style={[styles.wrap, { width: Math.max(side, 96) }]}
      testID={testID}
    >
      <Image
        source={match.asset}
        style={[styles.picture, { width: side, height: side }]}
        resizeMode="cover"
      />
      <View style={styles.label}>
        <Icon name="ai" size={size.iconSm} color={color.textSecondary} />
        <Text variant="caption" tone="tertiary" style={styles.text}>
          {MATERIAL_SAMPLE_LABEL}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[4], alignItems: 'flex-start' },
  picture: {
    borderRadius: radius.ctl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderSubtle,
    backgroundColor: color.bgSunken,
  },
  label: { flexDirection: 'row', alignItems: 'flex-start', gap: space[2] },
  text: { flexShrink: 1 },
});
