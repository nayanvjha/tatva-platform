import { Check, LayoutDashboard, Lock, MessageCircle } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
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
 * Spectral on subtle ground), the name in label 15, the meta line "Living room · 9 items", the
 * privacy line every card prints ("Private" with a lock, "Shared") and the "Made with AI" Tag
 * when it applies. An empty board draws sunken ground with "No items yet". `variant="row"` is the
 * C-04 and H-11 form: a 56 thumbnail, the name, the item count and a check when selected or
 * saved. Passing `checked` makes the row a checkbox (C-04 multi-board save): the check circle at
 * the right is empty or filled, `meta` and `reason` ("Same room as this idea") sit under the name
 * and `pending` swaps the circle for a spinner. A board opened offline that was never cached is
 * not openable ("Not available offline"). Privacy is also in the accessible name; there are no
 * counts of people and no likes.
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
  checked,
  meta: metaLine,
  reason,
  pending = false,
  disabled = false,
  opens = false,
  onPress,
  onLongPress,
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
  /** C-04 checklist: the item is on this board (true) or not (false); undefined keeps the button. */
  checked?: boolean;
  /** Row only: replaces the item count line, "Bedroom, 12 items". */
  meta?: string;
  /** Row only: why the board is suggested, in bronze under the meta line. */
  reason?: string;
  /** Row only: a save or unsave on this board is in flight. */
  pending?: boolean;
  /** Row only: offline or otherwise unavailable; the screen shows the reason. */
  disabled?: boolean;
  /** Row variant: the row opens the board (H-11) rather than saving into it (C-04). */
  opens?: boolean;
  onPress?: () => void;
  /** Card only: B-01 opens "More actions" on a long press (D-A3-14, no haptic). */
  onLongPress?: () => void;
}) {
  const reduce = useReducedMotion();
  const privacy = shared ? COPY['B01.privacy.shared'] : COPY['B01.privacy.private'];
  const blocked = unavailableOffline || full !== undefined;
  const meta = fmt.boardMeta(roomLabel, itemCount);

  if (variant === 'row' && checked !== undefined) {
    const caption =
      full !== undefined ? fmt.boardFull(full) : (metaLine ?? fmt.itemCount(itemCount));
    const off = blocked || disabled;
    return (
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={fmt.boardCheckLabel(name, caption, checked)}
        accessibilityState={{ checked, disabled: off, busy: pending }}
        disabled={off || pending || !onPress}
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed, off && styles.rowOff]}
      >
        <View style={[styles.thumb, { width: ROW_THUMB, height: ROW_THUMB }]}>
          <CoverArt cover={cover} thumbs={thumbs} name={name} itemCount={itemCount} compact />
        </View>
        <View style={styles.rowText}>
          <Text variant="label" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {caption}
          </Text>
          {reason ? (
            <Text variant="caption" style={styles.reason}>
              {reason}
            </Text>
          ) : null}
        </View>
        {full !== undefined ? null : (
          <View style={styles.checkWrap}>
            {pending ? (
              <ActivityIndicator size="small" color={color.textSecondary} />
            ) : (
              <View style={[styles.ring, checked && styles.ringOn]} testID="board-check">
                {checked ? (
                  <Check
                    size={size.iconSm}
                    strokeWidth={2}
                    absoluteStrokeWidth
                    color={color.textOnAction}
                  />
                ) : null}
              </View>
            )}
          </View>
        )}
      </Pressable>
    );
  }

  if (variant === 'row') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          opens ? fmt.boardOpenRowLabel(name, itemCount) : fmt.boardRowLabel(name, itemCount)
        }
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
      onLongPress={blocked ? undefined : onLongPress}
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
      {unavailableOffline ? null : (
        // The privacy line on every card (prompt 61.1 hesitation: "Can anyone else see this?").
        <View style={styles.privacy}>
          {shared ? (
            <MessageCircle
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textTertiary}
            />
          ) : (
            <Lock
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textTertiary}
            />
          )}
          <Text variant="caption" tone="tertiary" numberOfLines={1}>
            {privacy}
          </Text>
        </View>
      )}
      {madeWithAi ? (
        <View style={styles.tag}>
          <Tag label={COPY['B01.tag.ai']} />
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
  // tatva-boards "B-01 / Cover failed": only the failed card falls back to the typographic cover.
  const [failed, setFailed] = useState(false);
  if (cover && !failed) {
    const blur = decodeThumbhashToDataUri(cover.placeholderHash);
    return (
      <>
        {blur ? <Image source={{ uri: blur }} style={styles.fill} resizeMode="cover" /> : null}
        <Image
          source={{ uri: cover.uri }}
          style={styles.fill}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          onError={() => setFailed(true)}
          testID="board-cover-image"
        />
      </>
    );
  }
  if (!failed && thumbs.length >= 2) {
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
  if (!failed && thumbs.length === 1) {
    return <Image source={{ uri: thumbs[0]! }} style={styles.fill} resizeMode="cover" />;
  }
  if (itemCount === 0 && !failed) {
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
  privacy: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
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
  rowOff: { opacity: 0.5 },
  reason: { color: color.textLink },
  // C-04 check circle: 24, an empty ring or the bronze fill with a white check.
  ring: {
    width: space[24],
    height: space[24],
    borderRadius: radius.ctl,
    borderWidth: size.indicator,
    borderColor: color.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringOn: { backgroundColor: color.actionPrimary, borderColor: color.actionPrimary },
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
