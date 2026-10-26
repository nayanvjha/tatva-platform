import type { BoardItem } from '@tatva/contracts';
import { useMemo } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, space } from '@/theme';
import { COPY } from '../canvas/copy';
import { decodeThumbhashToDataUri } from '../canvas/placeholder';
import { NoteCard } from '../canvas/NoteCard';
import { SwatchChip } from '../canvas/SwatchChip';
import { OverflowButton } from '../safety/OverflowMenu';
import { Text } from '../Text';

/** Width over height of a tile, for the masonry slot (notes and swatches are square). */
export function aspectOf(item: BoardItem): number {
  if (item.kind !== 'idea') return 1;
  const img = item.idea?.image;
  if (img?.width && img.height) return img.width / img.height;
  if (item.snapshot.w && item.snapshot.h) return item.snapshot.w / item.snapshot.h;
  return 4 / 3;
}

/**
 * One B-02 or B-06 tile (prompt 61.2): an idea photo with its source line, a note, or a colour.
 * An idea whose source is gone keeps its snapshot (the title and the blur at its aspect) with "No
 * longer available on Tatva" (Canvas rule 3). `onMenu` adds the per-tile "Item actions" button;
 * B-06 passes none.
 */
export function BoardItemTile({
  item,
  width,
  onOpen,
  onMenu,
}: {
  item: BoardItem;
  width: number;
  onOpen?: () => void;
  onMenu?: () => void;
}) {
  const blur = useMemo(
    () => decodeThumbhashToDataUri(item.snapshot.placeholder_hash),
    [item.snapshot.placeholder_hash],
  );
  const menu = onMenu ? (
    <View style={styles.menu}>
      <OverflowButton label={itemMenuLabel(item)} onPress={onMenu} />
    </View>
  ) : null;

  if (item.kind === 'note') {
    return (
      <View style={{ width }}>
        <NoteCard text={item.note_text ?? ''} />
        {menu}
      </View>
    );
  }
  if (item.kind === 'colour_swatch' && item.swatch) {
    return (
      <View style={{ width }}>
        <SwatchChip hex={item.swatch.hex} name={item.swatch.name} side={width} />
        {menu}
      </View>
    );
  }

  const height = width / Math.min(4 / 3, Math.max(3 / 4, aspectOf(item)));
  const idea = item.idea;
  const title = item.snapshot.title ?? '';
  const maker = idea?.professional.display_name ?? item.snapshot.professional_name ?? '';
  if (!idea) {
    return (
      <View
        style={{ width }}
        accessible
        accessibilityLabel={`${title}. ${COPY['B02.item.noLongerAvailable']}`}
      >
        <View style={[styles.photo, styles.gone, { height }]}>
          {blur ? <Image source={{ uri: blur }} style={StyleSheet.absoluteFill} /> : null}
        </View>
        <Text variant="small" tone="secondary" numberOfLines={1}>
          {COPY['B02.item.noLongerAvailable']}
        </Text>
        {menu}
      </View>
    );
  }
  return (
    <View style={{ width }}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={[idea.image.alt || title, maker ? `by ${maker}` : '']
          .filter(Boolean)
          .join(', ')}
        onPress={onOpen}
        disabled={!onOpen}
        style={[styles.photo, { height }]}
      >
        {blur ? <Image source={{ uri: blur }} style={StyleSheet.absoluteFill} /> : null}
        <Image
          source={{ uri: idea.image.url }}
          style={StyleSheet.absoluteFill}
          accessibilityIgnoresInvertColors
          accessible={false}
        />
      </Pressable>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {maker}
      </Text>
      {menu}
    </View>
  );
}

export function itemMenuLabel(item: BoardItem): string {
  if (item.kind === 'note') return `Item actions, ${COPY['B02.note.label']}`;
  if (item.kind === 'colour_swatch') return `Item actions, ${item.swatch?.name ?? ''}`;
  return `Item actions, ${item.snapshot.title ?? item.idea?.image.alt ?? ''}`;
}

const styles = StyleSheet.create({
  photo: { overflow: 'hidden', borderRadius: radius.img, backgroundColor: color.bgSunken },
  gone: { opacity: 0.6 },
  menu: { alignItems: 'flex-end', marginTop: -space[8] },
});
