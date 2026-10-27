import { Check, LayoutDashboard } from 'lucide-react-native';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import { color, radius, size, space } from '@/theme';
import { Tag } from '../Display';
import { Text } from '../Text';
import { AITagCorner } from './AITag';
import { COPY, fmt } from './copy';
import { decodeThumbhashToDataUri } from './placeholder';

export interface BoardCover {
  uri: string;
  placeholderHash?: string | null;
}

/** "Shared" wins over "Made with AI"; the AITag still sits on the cover corner (prompt 61.1). */
export function boardTag(shared: boolean, madeWithAi: boolean): string | null {
  if (shared) return COPY['B01.tag.shared'];
  return madeWithAi ? COPY['B01.tag.ai'] : null;
}

const PRESS_SCALE = 0.98;
const ROW_THUMB = space[56];

/**
 * BoardCard (component 69.14, prompt 61.1, resolution R3): a 4:5 cover (the owner's cover, else
 * the first image, else a 2 by 2 mosaic of up to four thumbnails, else the board name set in
 * Spectral on subtle ground), the name in label 15, the meta line "Living room · 9 items" and at
 * most one Tag. An empty board draws sunken ground with "No items yet". `variant="row"` is the
 * C-04 and H-11 form: a 56 thumbnail, the name, the item count and a check when selected or
 * saved. A board opened offline that was never cached is not openable ("Not available offline").
 * Privacy is always in the accessible name; there are no counts of people and no likes.
 */
export function BoardCard({
  variant = 'card',
  name,
  itemCount,
  roomLabel,
  cover,
  thumbs = [],
  shared = false,
  madeWithAi = false,
  selected = false,
  saved = false,
  unavailableOffline = false,
  full,
  onPress,
}: {
  variant?: 'card' | 'row';
  name: string;
  itemCount: number;
  roomLabel?: string | null;
  cover?: BoardCover | null;
  /** First images of the board for the mosaic fallback, at most four are drawn. */
  thumbs?: readonly string[];
  shared?: boolean;
  madeWithAi?: boolean;
  /** C-04: the row is the chosen board. */
  selected?: boolean;
  /** C-04: the item is already on this board. */
  saved?: boolean;
  unavailableOffline?: boolean;
  /** C-04: the board is at its item limit, `{n}` from settings; the row is disabled. */
  full?: number;
  onPress?: () => void;
}) {
  const reduce = useReducedMotion();
  const tag = boardTag(shared, madeWithAi);
  const privacy = shared ? COPY['B01.privacy.shared'] : COPY['B01.privacy.private'];
  const blocked = unavailableOffline || full !== undefined;
  const meta = fmt.boardMeta(roomLabel, itemCount);

  if (variant === 'row') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={fmt.boardRowLabel(name, itemCount)}
        accessibilityState={{ selected: selected || saved, disabled: blocked }}
        disabled={blocked || !onPress}
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          selected && styles.rowOn,
          pressed && styles.rowPressed,
        ]}
      >
        <View style={[styles.thumb, { width: ROW_THUMB, height: ROW_THUMB }]}>
          <CoverArt cover={cover} thumbs={thumbs} name={name} itemCount={itemCount} compact />
        </View>
        <View style={styles.rowText}>
          <Text variant="label" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="caption" tone="secondary">
            {full !== undefined ? fmt.boardFull(full) : fmt.itemCount(itemCount)}
          </Text>
        </View>
        {saved || selected ? (
          <View style={styles.checkWrap}>
            <View style={styles.check}>
              <Check
                size={size.iconSm}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={color.selectedText}
              />
            </View>
          </View>
        ) : null}
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={fmt.boardLabel(name, itemCount, privacy)}
      accessibilityState={{ disabled: blocked }}
      disabled={blocked || !onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && !reduce && styles.pressed]}
    >
      <View style={styles.cover} testID="board-cover">
        {unavailableOffline ? (
          <View style={styles.typographic}>
            <Text variant="title3" numberOfLines={3} style={styles.display}>
              {name}
            </Text>
            <Text variant="caption" tone="tertiary">
              {COPY['B01.card.offline']}
            </Text>
          </View>
        ) : (
          <CoverArt cover={cover} thumbs={thumbs} name={name} itemCount={itemCount} />
        )}
        {madeWithAi ? <AITagCorner /> : null}
      </View>
      <Text variant="label" numberOfLines={2} style={styles.name}>
        {name}
      </Text>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {meta}
      </Text>
      {tag ? (
        <View style={styles.tag}>
          <Tag label={tag} />
        </View>
      ) : null}
    </Pressable>
  );
}

function CoverArt({
  cover,
  thumbs,
  name,
  itemCount,
  compact = false,
}: {
  cover?: BoardCover | null;
  thumbs: readonly string[];
  name: string;
  itemCount: number;
  compact?: boolean;
}) {
  if (cover) {
    const blur = decodeThumbhashToDataUri(cover.placeholderHash);
    return (
      <>
        {blur ? <Image source={{ uri: blur }} style={styles.fill} resizeMode="cover" /> : null}
        <Image
          source={{ uri: cover.uri }}
          style={styles.fill}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
      </>
    );
  }
  if (thumbs.length >= 2) {
    const four = thumbs.slice(0, 4);
    return (
      <View style={styles.mosaic} testID="board-mosaic">
        {four.map((uri, i) => (
          <Image
            key={`${uri}-${i}`}
            source={{ uri }}
            style={styles.mosaicCell}
            resizeMode="cover"
          />
        ))}
      </View>
    );
  }
  if (thumbs.length === 1) {
    return <Image source={{ uri: thumbs[0]! }} style={styles.fill} resizeMode="cover" />;
  }
  if (itemCount === 0) {
    return (
      <View style={styles.emptyCover} testID="board-empty-cover">
        <LayoutDashboard
          size={compact ? size.iconSm : size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textTertiary}
        />
        {compact ? null : (
          <Text variant="caption" tone="tertiary">
            {COPY['B01.card.empty']}
          </Text>
        )}
      </View>
    );
  }
  return (
    <View style={styles.typographic} testID="board-typographic-cover">
      <Text variant={compact ? 'caption' : 'title3'} numberOfLines={3} style={styles.display}>
        {name}
      </Text>
    </View>
  );
}

const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;
const styles = StyleSheet.create({
  card: { gap: space[4] },
  pressed: { transform: [{ scale: PRESS_SCALE }] },
  // 4:5 cover (resolution R3).
  cover: {
    width: '100%',
    aspectRatio: 4 / 5,
    overflow: 'hidden',
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  fill,
  mosaic: { ...fill, flexDirection: 'row', flexWrap: 'wrap', gap: size.indicator },
  mosaicCell: { width: '49%', height: '49%', backgroundColor: color.bgSunken },
  emptyCover: {
    ...fill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[4],
    backgroundColor: color.bgSunken,
  },
  typographic: {
    ...fill,
    justifyContent: 'center',
    padding: space[12],
    gap: space[4],
    backgroundColor: color.bgSubtle,
  },
  display: { color: color.textPrimary },
  name: { paddingTop: space[4] },
  tag: { alignItems: 'flex-start', paddingTop: space[4] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[4],
    paddingHorizontal: space[8],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: 'transparent',
  },
  rowOn: { borderColor: color.borderSelected, backgroundColor: color.surfaceSelected },
  rowPressed: { backgroundColor: color.bgSubtle },
  rowText: { flex: 1, gap: space[2] },
  thumb: { overflow: 'hidden', borderRadius: radius.tile, backgroundColor: color.bgSunken },
  checkWrap: {
    width: size.target,
    height: size.target,
    alignItems: 'center',
    justifyContent: 'center',
  },
  check: {
    width: space[24],
    height: space[24],
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.selectedBg,
  },
});
