import { useState, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';

/** Kit tile size on the C-02 strips (`.x-cov .k-tile`, 132 square). */
export const STRIP_TILE = 132;

export interface StripItem {
  key: string;
  uri: string | null;
  /** The tile's accessible name: "Photo 4 of 9, kitchen, stone island with slatted oak". */
  label: string;
  /** A title under the tile ("More from {first}" covers); none on project photos. */
  title?: string;
  onPress: () => void;
}

function StripTile({ item }: { item: StripItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.label}
      onPress={item.onPress}
      style={({ pressed }) => [styles.cell, pressed && styles.pressed]}
    >
      <View style={styles.tile}>
        {item.uri && !failed ? (
          <Image
            source={{ uri: item.uri }}
            style={styles.fill}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
            accessible={false}
          />
        ) : null}
      </View>
      {item.title ? (
        <Text variant="caption" tone="secondary" numberOfLines={2} accessible={false}>
          {item.title}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * One C-02 strip (tatva-canvas `strips()`): a title 2 heading with an optional trailing slot
 * ("8 more"), then 132 tiles in a horizontal rail that bleeds to the right edge. Nothing is drawn
 * without items, so a one-photo project or a maker with one project shows no strip.
 */
export function IdeaStrip({
  title,
  trailing,
  items,
  testID,
}: {
  title: string;
  trailing?: ReactNode;
  items: readonly StripItem[];
  testID?: string;
}) {
  if (items.length === 0) return null;
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.head}>
        <Text variant="title2" accessibilityRole="header" style={styles.flex}>
          {title}
        </Text>
        {trailing}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
        accessibilityLabel={title}
      >
        {items.map((item) => (
          <StripTile key={item.key} item={item} />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[12], paddingTop: space[20] },
  head: { flexDirection: 'row', alignItems: 'baseline', gap: space[12] },
  flex: { flex: 1 },
  // Bleeds to the right edge; the content keeps the gutter after the last tile.
  bleed: { marginRight: -size.gutter },
  row: { gap: space[12], paddingRight: size.gutter },
  cell: { width: STRIP_TILE, gap: space[4] },
  pressed: { transform: [{ scale: 0.98 }] },
  tile: {
    width: STRIP_TILE,
    height: STRIP_TILE,
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
  },
  fill: { width: '100%', height: '100%' },
});
