import { Icon } from '@tatva/icons/native';
import { Pressable, StyleSheet, View } from 'react-native';
import { editedAgo, type MoodboardCard as Card } from '@/lib/moodboards';
import { ROOM_LABEL } from '@/lib/portfolio';
import { color, radius, size, space } from '@/theme';
import { CanvasImage } from '../canvas/CanvasImage';
import { Text } from '../Text';
import { MOODBOARD } from './copy';

/**
 * MB-01: one card for a moodboard and for an old board that becomes one when opened. A 4:5 cover of
 * up to four of its pictures, else a band of its swatches, else its title set on sunken ground; then
 * the title, a room or "Shared" chip and "Edited 2 days ago". One TalkBack stop that names it.
 */
export function MoodboardCard({
  card,
  onPress,
  now,
}: {
  card: Card;
  onPress: () => void;
  now?: number;
}) {
  const room = card.kind === 'board' && card.room ? ROOM_LABEL[card.room] : null;
  const chip = card.kind === 'document' && card.shared ? MOODBOARD.sharedTag : room;
  const edited = editedAgo(card.updatedAt, now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={MOODBOARD.cardLabel(card.title, room, edited)}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      testID={`moodboard-card-${card.key}`}
    >
      <View style={styles.cover}>
        <Cover card={card} />
      </View>
      <Text variant="label" numberOfLines={1}>
        {card.title}
      </Text>
      <View style={styles.meta}>
        {chip ? (
          <View style={styles.chip}>
            <Text variant="caption" tone="secondary" numberOfLines={1}>
              {chip}
            </Text>
          </View>
        ) : null}
        <Text variant="caption" tone="secondary" numberOfLines={1} style={styles.flex}>
          {edited}
        </Text>
      </View>
    </Pressable>
  );
}

function Cover({ card }: { card: Card }) {
  const files = card.kind === 'document' ? (card.preview?.file_ids ?? []) : [];
  const swatches = card.kind === 'document' ? (card.preview?.swatches ?? []) : [];
  if (card.kind === 'document' && files.length > 0)
    return (
      <View style={styles.mosaic}>
        {files.slice(0, files.length >= 4 ? 4 : 1).map((f) => (
          <View key={f} style={files.length >= 4 ? styles.quarter : styles.fill}>
            <CanvasImage docId={card.id} fileId={f} onScreen={false} label={card.title} />
          </View>
        ))}
      </View>
    );
  if (swatches.length > 0)
    return (
      <View style={styles.bands}>
        {swatches.map((hex, i) => (
          // A member's own swatch colour, drawn as it was chosen; not a theme colour.
          <View key={`${hex}-${i}`} style={[styles.band, { backgroundColor: hex }]} />
        ))}
      </View>
    );
  return (
    <View style={styles.blank}>
      {card.kind === 'board' ? (
        <View style={styles.badge}>
          <Icon name="dashboard" size={size.iconSm} color={color.textSecondary} />
          <Text variant="caption" tone="secondary">
            {MOODBOARD.oldBoard}
          </Text>
        </View>
      ) : null}
      <Text variant="title3" numberOfLines={3} style={styles.blankTitle}>
        {card.title}
      </Text>
      <Text variant="caption" tone="secondary">
        {MOODBOARD.items(card.count)}
      </Text>
    </View>
  );
}

const fill = { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 };
const styles = StyleSheet.create({
  card: { gap: space[4], minHeight: size.target },
  pressed: { opacity: 0.85 },
  cover: {
    width: '100%',
    aspectRatio: 4 / 5,
    overflow: 'hidden',
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  mosaic: { ...fill, flexDirection: 'row', flexWrap: 'wrap' },
  quarter: { width: '50%', height: '50%' },
  fill,
  bands: { ...fill, flexDirection: 'row' },
  band: { flex: 1 },
  blank: { ...fill, padding: space[12], justifyContent: 'flex-end', gap: space[4] },
  blankTitle: { color: color.textPrimary },
  badge: {
    position: 'absolute',
    top: space[8],
    left: space[8],
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
  },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  chip: {
    paddingHorizontal: space[8],
    paddingVertical: space[2],
    borderRadius: radius.ctl,
    backgroundColor: color.bgSubtle,
  },
  flex: { flex: 1 },
});
