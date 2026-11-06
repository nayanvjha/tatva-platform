import { Bookmark, BookmarkCheck, ImageOff } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import { color, radius, size, space } from '@/theme';
import { SampleTag, Tag } from '../Display';
import { IconButton } from '../IconButton';
import { Text } from '../Text';
import { AITagCorner } from './AITag';
import { COPY, fmt } from './copy';
import { clampAspect } from './masonry-layout';
import { decodeThumbhashToDataUri } from './placeholder';

export interface IdeaImage {
  /** The `w400` or `w800` variant for the tile width (MB-2); today any image URI. */
  uri: string;
  /** Stored pixel size: the tile reserves its exact height from these before the image loads. */
  width: number;
  height: number;
  /** Base64 thumbhash (`placeholder_hash`); null shows the sunken ground only. */
  placeholderHash?: string | null;
}

const PRESS_SCALE = 0.98;
/** The overflow action's spoken name (TC-6a); the menu itself lives with its screen. */
const COPY_MORE = 'More options';

/**
 * IdeaTile (component 69.12, prompt 60.1, resolutions R1, R6, R12): one published portfolio
 * photograph at its own aspect clamped to 3:4 to 4:3, centre-cropped, the caption under the tile
 * in Plex 13 (room, then maker), a save control at the top-end corner in a 44 target. The photo
 * stands on sunken ground at its final size, then the thumbhash blur, then the image: no layout
 * shift, no flat colour, no shimmer. A failed image shows "Tap to try again". `aiTag` draws the
 * AITag in the bottom-start corner and is always false until MB-8; AI images never use the feed.
 * Pure presentation: no network, no logging.
 */
export function IdeaTile({
  image,
  room,
  professional,
  width,
  onPress,
  onSave,
  saved = false,
  saving = false,
  aiTag = false,
  sample = false,
  tag,
  name,
  onMore,
}: {
  image: IdeaImage;
  /** "Bedroom": the room label. */
  room: string;
  /** The maker's short name, "Kavya R.". */
  professional: string;
  /** Tile width in points, from the grid. */
  width: number;
  onPress: () => void;
  /** Absent while boards are off (MB-4): the tile then shows no save control. */
  onSave?: () => void;
  saved?: boolean;
  saving?: boolean;
  aiTag?: boolean;
  /** A staging sample professional's work (D-FO): a "Sample" tag on the photo. */
  sample?: boolean;
  /**
   * A library design's kind tag ("Licensed", "Product photo", "Tatva editorial", D-TC-48), in the
   * same corner as "Sample"; "Sample" wins when both apply.
   */
  tag?: string;
  /**
   * The tile's spoken name when it is not "{room}, by {maker}": a Studio design reads
   * "{title}, by {maker}" with ", sample" for a seed design (28/08 section 3, TC2.5).
   */
  name?: string;
  /**
   * TC-6a (D-TC-93): the tile's overflow menu ("Not for me"), opened by a long press or the
   * screen reader's "More options" action. No visible control is added to the tile.
   */
  onMore?: () => void;
}) {
  const reduce = useReducedMotion();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const aspect = clampAspect(image.width, image.height);
  const height = width / aspect;
  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };
  const blur = useMemo(
    () => decodeThumbhashToDataUri(image.placeholderHash),
    [image.placeholderHash],
  );

  return (
    <View style={{ width }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          // A library design (tagged, never saveable, D-TC-49) is read by its name alone.
          name && tag && !onSave
            ? name
            : name
              ? fmt.namedLabel(name, saved)
              : fmt.ideaLabel(room, professional, saved)
        }
        accessibilityHint={failed ? COPY['C01.imageFailed'] : undefined}
        onPress={failed ? retry : onPress}
        onLongPress={onMore}
        accessibilityActions={onMore ? [{ name: 'more', label: COPY_MORE }] : undefined}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'more') onMore?.();
        }}
        style={({ pressed }) => [pressed && !reduce && styles.pressed]}
      >
        <View style={[styles.photo, { width, height }]} testID="idea-photo">
          {blur ? <Image source={{ uri: blur }} style={styles.fill} resizeMode="cover" /> : null}
          {failed ? (
            <View style={styles.failed}>
              <ImageOff
                size={size.iconMd}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={color.textTertiary}
              />
              <Text variant="caption" tone="tertiary">
                {COPY['C01.imageFailed']}
              </Text>
            </View>
          ) : (
            <Image
              key={attempt}
              source={{ uri: image.uri }}
              style={styles.fill}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
              onError={() => setFailed(true)}
            />
          )}
          {aiTag ? <AITagCorner /> : null}
          {sample ? (
            <View style={styles.sample} pointerEvents="none">
              <SampleTag />
            </View>
          ) : tag ? (
            <View style={styles.sample} pointerEvents="none">
              <Tag label={tag} />
            </View>
          ) : null}
        </View>
        <View style={styles.caption}>
          <Text variant="caption" numberOfLines={1}>
            {room}
          </Text>
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {professional}
          </Text>
        </View>
      </Pressable>
      {onSave ? (
        <View style={styles.save} pointerEvents="box-none">
          <IconButton
            icon={saved ? BookmarkCheck : Bookmark}
            variant="on-image"
            label={fmt.saveLabel(room, saved)}
            selected={saved}
            loading={saving}
            onPress={onSave}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { transform: [{ scale: PRESS_SCALE }] },
  photo: {
    overflow: 'hidden',
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sample: { position: 'absolute', left: space[8], bottom: space[8] },
  failed: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[4],
    backgroundColor: color.bgSunken,
  },
  caption: { paddingTop: space[4] },
  save: { position: 'absolute', top: space[8], right: space[8] },
});
