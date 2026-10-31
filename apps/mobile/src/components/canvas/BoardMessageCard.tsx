import { Check, ChevronRight, Clock, Eye, LayoutDashboard } from 'lucide-react-native';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { AITag } from './AITag';
import { COPY, fmt } from './copy';

/** `received` is the recipient's card: no delivery line (MB-3). */
export type BoardCardState = 'sending' | 'sent' | 'received' | 'no_longer_shared';

/**
 * BoardMessageCard (component 69.29 on the 69.0B shell, prompt 61.5): a board shared into a
 * conversation as a view-only card. Raised fill, hairline, radius 16, padding 12. Row one is the
 * type line (the `layout-dashboard` icon and "Board", the AITag when any item is AI-made). The
 * body is a 3-up thumbnail block, the name, "Living room · 14 items" and "View only". One target:
 * the whole card opens B-06 for the recipient and B-02 for the owner. When the owner stops
 * sharing, the card stays but the cover is replaced by a typographic placeholder, it says "No
 * longer shared" and it does not open. Time and the delivery tick belong to the message bubble.
 * A3 (tatva-boards "B-05 / Sent, recipient side"): an openable card ends in the "Open board" row
 * with a chevron. One cover image and no "Updated" caption: the stored card has neither (D-A3-16).
 */
export function BoardMessageCard({
  boardName,
  itemCount,
  roomLabel,
  cover = [],
  state,
  madeWithAi = false,
  from,
  time,
  onOpen,
}: {
  boardName: string;
  itemCount: number;
  roomLabel?: string | null;
  /** The board's first three image URIs. */
  cover?: readonly string[];
  state: BoardCardState;
  madeWithAi?: boolean;
  /** Sender's name for the accessible name, "Ananya Mehra". */
  from?: string;
  time?: string;
  onOpen?: () => void;
}) {
  const closed = state === 'no_longer_shared';
  const label = closed
    ? `Board: ${boardName}, ${COPY['B05.card.noLongerShared'].toLowerCase()}`
    : fmt.cardLabel(boardName, itemCount, from, time);
  const body = (
    <>
      <View style={styles.type}>
        <LayoutDashboard
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
        <Text variant="eyebrow" tone="tertiary" style={styles.flex}>
          {COPY['B05.card.type']}
        </Text>
        {madeWithAi ? <AITag /> : null}
      </View>
      <View style={styles.cover} testID={closed ? 'card-cover-closed' : 'card-cover'}>
        {closed ? (
          <View style={styles.closed}>
            <Text variant="label" numberOfLines={2} style={styles.display}>
              {boardName}
            </Text>
          </View>
        ) : (
          <ThreeUp uris={cover.slice(0, 3)} />
        )}
      </View>
      <Text variant="label" numberOfLines={2}>
        {boardName}
      </Text>
      {closed ? (
        <Text variant="small" tone="secondary">
          {COPY['B05.card.noLongerShared']}
        </Text>
      ) : (
        <>
          <Text variant="small" tone="secondary" numberOfLines={1}>
            {fmt.boardMeta(roomLabel, itemCount)}
          </Text>
          <View style={styles.viewOnly}>
            <Eye
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textTertiary}
            />
            <Text variant="caption" tone="tertiary">
              {COPY['B05.card.viewOnly']}
            </Text>
          </View>
          {onOpen ? (
            <View style={styles.open} testID="card-open-row">
              <Text variant="label" style={styles.openText}>
                {COPY['B05.card.open']}
              </Text>
              <ChevronRight
                size={size.iconSm}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={color.textLink}
              />
            </View>
          ) : null}
        </>
      )}
    </>
  );
  return (
    <View style={styles.outer}>
      {closed ? (
        <View accessible accessibilityRole="text" accessibilityLabel={label} style={styles.card}>
          {body}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onOpen}
          disabled={!onOpen}
          style={({ pressed }) => [styles.card, pressed && styles.pressed]}
        >
          {body}
        </Pressable>
      )}
      {state === 'sending' ? (
        <View style={styles.status}>
          <Clock
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
          <Text variant="caption" tone="tertiary">
            {COPY['B05.card.sending']}
          </Text>
        </View>
      ) : state === 'sent' ? (
        <View style={styles.status}>
          <Check
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
          <Text variant="caption" tone="tertiary">
            {COPY['B05.card.sent']}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** One large image on the left and two stacked on the right, 2 apart; fewer images fill the block. */
function ThreeUp({ uris }: { uris: readonly string[] }) {
  if (uris.length === 0) return <View style={styles.fill} />;
  if (uris.length === 1) {
    return <Image source={{ uri: uris[0]! }} style={styles.fill} resizeMode="cover" />;
  }
  return (
    <View style={styles.threeUp}>
      <Image source={{ uri: uris[0]! }} style={styles.big} resizeMode="cover" />
      <View style={styles.stack}>
        {uris.slice(1).map((uri, i) => (
          <Image key={`${i}-${uri}`} source={{ uri }} style={styles.small} resizeMode="cover" />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { gap: space[4] },
  card: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.img,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  pressed: { backgroundColor: color.bgSubtle },
  type: { flexDirection: 'row', alignItems: 'center', gap: space[8], minHeight: size.tag },
  flex: { flex: 1 },
  // 4:3 block, radius 12.
  cover: {
    width: '100%',
    aspectRatio: 4 / 3,
    overflow: 'hidden',
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
  fill: { width: '100%', height: '100%', backgroundColor: color.bgSunken },
  threeUp: { flex: 1, flexDirection: 'row', gap: size.indicator },
  big: { flex: 2, height: '100%' },
  stack: { flex: 1, gap: size.indicator },
  small: { flex: 1, width: '100%' },
  closed: {
    flex: 1,
    justifyContent: 'center',
    padding: space[12],
    backgroundColor: color.bgSubtle,
  },
  display: { color: color.textPrimary },
  viewOnly: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  open: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space[8],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  openText: { color: color.textLink },
  status: { flexDirection: 'row', alignItems: 'center', gap: space[4], alignSelf: 'flex-end' },
});
