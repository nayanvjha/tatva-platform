import { ArrowRight, type LucideIcon } from 'lucide-react-native';
import { Image, type ImageSourcePropType, Pressable, StyleSheet, View } from 'react-native';
import { IMAGE_GRADIENT } from '@/components/SignInParts';
import { Text } from '@/components/Text';
import { color, elevation, radius, size, space } from '@/theme';
import { AITag } from '../ai/AITag';
import { AI_TAG } from '../ai/copy';

/** Door sizes (kit k-featuretile): Lead 4:3, Pair 4:5, Band 16:9; Small 16:9, 1:1, 21:9 (H-11). */
const RATIO = {
  lead: { full: 4 / 3, small: 16 / 9 },
  pair: { full: 4 / 5, small: 1 },
  band: { full: 16 / 9, small: 21 / 9 },
} as const;

export type FeatureTileVariant = keyof typeof RATIO;

/**
 * FeatureTile (kit k-featuretile, prompt 70.1): one Home door. A bundled photograph, a raised white
 * icon square, the title and two-line description on the image gradient, and an arrow circle. The
 * whole tile is one link named "{title}. {description}". Photographs are Tatva placeholder art,
 * never a professional's work or name (70.1 acceptance). Small hides the description (H-11).
 * With `after` the photograph splits into a before and a generated after (the Design with AI band),
 * and the after half carries the AITag, which the link's name also says (70.13 check 4).
 */
export function FeatureTile({
  title,
  description,
  icon: Icon,
  image,
  after,
  variant,
  small = false,
  onPress,
}: {
  title: string;
  description: string;
  icon: LucideIcon;
  image: ImageSourcePropType;
  /** The generated half of a before and after pair; tagged "Made with AI". */
  after?: ImageSourcePropType;
  variant: FeatureTileVariant;
  small?: boolean;
  onPress: () => void;
}) {
  const ratio = RATIO[variant][small ? 'small' : 'full'];
  // The Pair arrow sits at the top so the title gets the full width (k-featuretile--pair).
  const arrowTop = variant === 'pair' && !small;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${title}. ${description}${after ? `. ${AI_TAG}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        { aspectRatio: ratio },
        variant === 'pair' ? styles.pair : styles.full,
        pressed && styles.pressed,
      ]}
    >
      <Image
        source={image}
        resizeMode="cover"
        style={after ? styles.before : styles.photo}
        accessible={false}
        accessibilityIgnoresInvertColors
      />
      {after ? (
        <View style={styles.after} pointerEvents="none">
          <Image
            source={after}
            resizeMode="cover"
            style={styles.photo}
            accessible={false}
            accessibilityIgnoresInvertColors
          />
          <View
            style={styles.tag}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <AITag variant="scrim" />
          </View>
        </View>
      ) : null}
      <View style={[styles.icon, elevation.soft]} pointerEvents="none">
        <Icon
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textPrimary}
        />
      </View>
      <View
        style={[styles.band, arrowTop && styles.bandWide]}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <View style={[StyleSheet.absoluteFill, { experimental_backgroundImage: IMAGE_GRADIENT }]} />
        <Text variant="title2" tone="onInverse" numberOfLines={2}>
          {title}
        </Text>
        {small ? null : (
          <Text variant="small" tone="onInverse" numberOfLines={2}>
            {description}
          </Text>
        )}
      </View>
      <View
        style={[styles.arrow, arrowTop ? styles.arrowTop : styles.arrowBottom, elevation.soft]}
        pointerEvents="none"
      >
        <ArrowRight
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textPrimary}
        />
      </View>
    </Pressable>
  );
}

const ICON = space[40];
const ARROW = space[32] + space[4];

const styles = StyleSheet.create({
  tile: {
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
  },
  full: { width: '100%' },
  pair: { flex: 1, minWidth: 0 },
  pressed: { transform: [{ scale: 0.98 }] },
  // A bundled image carries its pixel size as a default width and height, which beats left and
  // right; set both so the photograph fits the tile instead of showing its top-left corner.
  photo: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  before: { position: 'absolute', top: 0, left: 0, width: '50%', height: '100%' },
  after: { position: 'absolute', top: 0, right: 0, width: '50%', height: '100%' },
  tag: { position: 'absolute', top: space[12], right: space[12] },
  icon: {
    position: 'absolute',
    top: space[12],
    left: space[12],
    width: ICON,
    height: ICON,
    borderRadius: radius.tile,
    backgroundColor: color.surfaceCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  band: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: space[24],
    paddingLeft: space[12],
    paddingRight: space[64],
    paddingBottom: space[12],
    gap: space[2],
  },
  bandWide: { paddingRight: space[12] },
  arrow: {
    position: 'absolute',
    right: space[12],
    width: ARROW,
    height: ARROW,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceCard,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowBottom: { bottom: space[12] },
  arrowTop: { top: space[12] + space[2] },
});
