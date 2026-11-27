import type { BoardItem } from '@tatva/contracts';
import { useMemo, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, space } from '@/theme';
import { COPY } from '../canvas/copy';
import { decodeThumbhashToDataUri } from '../canvas/placeholder';
import { NoteCard } from '../canvas/NoteCard';
import { SwatchChip } from '../canvas/SwatchChip';
import { AITag } from '../ai/AITag';
import { Avatar, SampleTag } from '../Display';
import { OverflowButton } from '../safety/OverflowMenu';
import { MaterialSample } from '../materials/MaterialSample';
import { materialSampleForNote } from '../materials/material-samples';
import { Text } from '../Text';
import { AI_PICTURE, AiPictureView } from './AiPicture';
import { BOARDS } from './copy';

/** Width over height of a tile, for the masonry slot (notes and swatches are square). */
export function aspectOf(item: BoardItem): number {
  if (item.kind !== 'idea' && item.kind !== 'library_design' && item.kind !== 'ai_design') return 1;
  const img = item.idea?.image;
  if (img?.width && img.height) return img.width / img.height;
  if (item.snapshot.w && item.snapshot.h) return item.snapshot.w / item.snapshot.h;
  return 4 / 3;
}

/**
 * One B-02 or B-06 tile (prompt 61.2, tatva-boards B-02): every item says where it came from in
 * plain words under the tile, never over the photo. An idea carries its title (label, two lines)
 * and the source line (avatar 24 and the maker's name, "Sample" for a labelled sample); a note
 * says "Your note" (B-06 passes the owner's "Priya M.'s note"); a colour keeps its name and code
 * from the SwatchChip. An idea whose source is gone keeps its snapshot (the blur at its aspect)
 * with "No longer available on Tatva" (Canvas rule 3). `onMenu` puts the 44 "Item actions" button
 * at the right of the caption; B-06 passes none.
 */
export function BoardItemTile({
  item,
  width,
  onOpen,
  onMenu,
  noteCaption = BOARDS.yourNote,
  goneCaption = BOARDS.savedIdea,
  note = null,
  madeWithAi = false,
}: {
  /** T2 materials: the board was made with AI, so a material note shows its shared sample. */
  madeWithAi?: boolean;
  item: BoardItem;
  /** TC-15 (D-EV-04): the item's own note, under its caption. */
  note?: string | null;
  width: number;
  onOpen?: () => void;
  onMenu?: () => void;
  /** The caption under a note: "Your note" for the owner. */
  noteCaption?: string;
  /** The caption under a gone item: the owner's preview says "Not shown to others" (B-06). */
  goneCaption?: string;
}) {
  const blur = useMemo(
    () => decodeThumbhashToDataUri(item.snapshot.placeholder_hash),
    [item.snapshot.placeholder_hash],
  );
  const menu = onMenu ? <OverflowButton label={itemMenuLabel(item)} onPress={onMenu} /> : null;
  const noteLine = note ? (
    <Text
      variant="small"
      tone="secondary"
      numberOfLines={2}
      accessibilityLabel={BOARDS.itemNoteA11y(note)}
      testID="item-note"
    >
      {note}
    </Text>
  ) : null;
  const caption = (lines: ReactNode) => (
    <View style={styles.caption}>
      <View style={styles.captionText}>
        {lines}
        {noteLine}
      </View>
      {menu}
    </View>
  );

  if (item.kind === 'note') {
    // T2 materials (D-T2-06): a made-with-AI note about a card's material shows that card's shared
    // sample picture under it, labelled "Illustrative sample, made with AI".
    const sample = madeWithAi ? materialSampleForNote(item.note_text ?? '') : null;
    return (
      <View style={[styles.tile, { width }]}>
        <NoteCard text={item.note_text ?? ''} />
        {sample ? (
          <MaterialSample match={sample} side={Math.min(96, width)} testID="note-material-sample" />
        ) : null}
        {caption(
          <Text variant="caption" tone="tertiary">
            {noteCaption}
          </Text>,
        )}
      </View>
    );
  }
  if (item.kind === 'colour_swatch' && item.swatch) {
    return (
      <View style={[styles.tile, { width }]}>
        <SwatchChip hex={item.swatch.hex} name={item.swatch.name} side={width} />
        {menu ? <View style={styles.swatchMenu}>{menu}</View> : null}
        {noteLine}
      </View>
    );
  }

  const height = width / Math.min(4 / 3, Math.max(3 / 4, aspectOf(item)));
  // T2-3b: the concept picture: the owner's own private picture, a "Private picture" tile for
  // anyone else (the owner's screens say who is looking, `AiPictureOwner`).
  if (item.kind === 'ai_design') {
    return (
      <View style={[styles.tile, { width }]} testID="ai-design-tile">
        <AiPictureView item={item} style={[styles.photo, { height }]} />
        {caption(
          <>
            <Text variant="label" numberOfLines={2}>
              {item.snapshot.title ?? AI_PICTURE.title}
            </Text>
            <View style={styles.start}>
              <AITag />
            </View>
          </>,
        )}
      </View>
    );
  }
  const idea = item.idea;
  const title = item.snapshot.title ?? '';
  const maker = idea?.professional.display_name ?? item.snapshot.professional_name ?? '';
  if (!idea) {
    return (
      <View
        style={[styles.tile, { width }]}
        accessible={!onMenu}
        accessibilityLabel={`${title}. ${COPY['B02.item.noLongerAvailable']}`}
      >
        <View style={[styles.photo, styles.gone, { height }]}>
          {blur ? <Image source={{ uri: blur }} style={StyleSheet.absoluteFill} /> : null}
          <Text variant="caption" tone="secondary" style={styles.goneText} numberOfLines={3}>
            {COPY['B02.item.noLongerAvailable']}
          </Text>
        </View>
        {caption(
          <Text variant="small" tone="tertiary">
            {goneCaption}
          </Text>,
        )}
      </View>
    );
  }
  return (
    <View style={[styles.tile, { width }]}>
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
      {caption(
        <>
          {title ? (
            <Text variant="label" numberOfLines={2}>
              {title}
            </Text>
          ) : null}
          {maker ? (
            <View style={styles.source}>
              <Avatar name={maker} size="xs" />
              <Text variant="small" tone="secondary" numberOfLines={1} style={styles.flex}>
                {maker}
              </Text>
            </View>
          ) : null}
          {item.is_sample ? (
            <View style={styles.start}>
              <SampleTag />
            </View>
          ) : null}
        </>,
      )}
    </View>
  );
}

export function itemMenuLabel(item: BoardItem): string {
  if (item.kind === 'note') return `Item actions, ${COPY['B02.note.label']}`;
  if (item.kind === 'colour_swatch') return `Item actions, ${item.swatch?.name ?? ''}`;
  return `Item actions, ${item.snapshot.title ?? item.idea?.image.alt ?? ''}`;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tile: { gap: space[8] },
  photo: { overflow: 'hidden', borderRadius: radius.img, backgroundColor: color.bgSunken },
  gone: { alignItems: 'center', justifyContent: 'center', padding: space[12] },
  goneText: { textAlign: 'center' },
  // Caption beside its 44 overflow, which overhangs the tile edge as on the sheet (x-cap).
  caption: { flexDirection: 'row', alignItems: 'flex-start', gap: space[2] },
  captionText: { flex: 1, gap: space[4], minWidth: 0 },
  source: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  start: { alignItems: 'flex-start' },
  swatchMenu: { alignItems: 'flex-end', marginTop: -space[8] },
});
