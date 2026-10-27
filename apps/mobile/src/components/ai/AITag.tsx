import { Wand } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { AI_TAG } from './copy';

export type AITagVariant = 'chip' | 'scrim' | 'icon';

/**
 * AITag, the one "Made with AI" label (prompt 68.3, component 69.20, CANON section 12.5.1): the
 * `wand` icon (OD-13 default) plus the words, never the icon alone except the `icon` variant on
 * tiles under 96 wide, which keeps the accessible name. `chip` is the neutral tag beside titles and
 * on cards; `scrim` sits on a generated image. Neutral colours only, never bronze, never a gradient.
 * The user cannot remove it.
 */
export function AITag({ variant = 'chip' }: { variant?: AITagVariant }) {
  const onImage = variant !== 'chip';
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={AI_TAG}
      style={[styles.tag, onImage ? styles.scrim : styles.chip, variant === 'icon' && styles.icon]}
    >
      <Wand
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={onImage ? color.viewerText : color.textPrimary}
      />
      {variant === 'icon' ? null : (
        <Text variant="caption" style={onImage ? styles.onImageText : undefined}>
          {AI_TAG}
        </Text>
      )}
    </View>
  );
}

/** The tag at the bottom-start corner of an image, 8 in from the edges. */
export function AITagCorner({ variant = 'chip' }: { variant?: AITagVariant }) {
  return (
    <View pointerEvents="none" style={styles.corner}>
      <AITag variant={variant} />
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    minHeight: size.tag,
    paddingHorizontal: size.tagPadX,
    borderRadius: radius.ctl,
  },
  chip: {
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  scrim: { backgroundColor: color.scrim },
  icon: { paddingHorizontal: space[4], minWidth: size.tag, justifyContent: 'center' },
  onImageText: { color: color.viewerText },
  corner: { position: 'absolute', left: space[8], bottom: space[8] },
});
