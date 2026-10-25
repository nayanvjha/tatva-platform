import { Wand } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { COPY } from './copy';

/**
 * "Made with AI" (component 69.20, resolutions R6 and R7): a white chip with the `wand` icon.
 * It is a kit asset here; no AI image exists before MB-8. Every tile that can show a generated
 * image takes `aiTag` and draws this chip in its bottom-start corner, so an AI image cannot be
 * drawn without it (QA-07).
 */
export function AITag() {
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={COPY['AI.tag']}
      style={styles.tag}
    >
      <Wand
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textPrimary}
      />
      <Text variant="caption">{COPY['AI.tag']}</Text>
    </View>
  );
}

/** The chip placed at the bottom-start corner of a photograph, 8 in from the edges. */
export function AITagCorner() {
  return (
    <View pointerEvents="none" style={styles.corner}>
      <AITag />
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
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  corner: { position: 'absolute', left: space[8], bottom: space[8] },
});
