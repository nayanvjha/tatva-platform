import type { Idea, RoomType } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { ideasApi } from '@/lib/ideas';
import { color, radius, space } from '@/theme';

export const RELATED = {
  title: 'Related ideas',
  sub: 'Real rooms by verified professionals',
};

/** How many ideas the rail shows (D-TB-43). */
export const RELATED_LIMIT = 6;

/**
 * "Related ideas" on AI results (TB-6, D-TB-43; 21/13:257): real photos from Ideas for the room and,
 * when known, the style. Ideas admit only photos professionals uploaded, so an AI image can never
 * appear here, and the AI result is never used as the query (68-AI patterns 567). Hidden when there
 * is nothing to show or the room is unknown; a tap opens C-02.
 */
export function RelatedIdeasRail({
  room,
  style,
}: {
  room: RoomType | null;
  style?: string | null;
}) {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  useEffect(() => {
    if (!room) return;
    let active = true;
    ideasApi
      .list({ rooms: [room], ...(style ? { styles: [style] } : {}) }, null, RELATED_LIMIT)
      .then((l) => active && setIdeas(l.data.slice(0, RELATED_LIMIT)))
      .catch(() => active && setIdeas([]));
    return () => {
      active = false;
    };
  }, [room, style]);
  if (!room || ideas.length === 0) return null;
  return (
    <View style={styles.wrap} testID="ai-related-ideas">
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
        {RELATED.title}
      </Text>
      <Text variant="caption" tone="tertiary">
        {RELATED.sub}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {ideas.map((idea) => (
          <Pressable
            key={idea.id}
            accessibilityRole="button"
            accessibilityLabel={`${idea.image.alt}. ${idea.professional.display_name}`}
            onPress={() => router.push(`/ideas/${idea.id}`)}
            style={styles.tile}
          >
            <Image source={{ uri: idea.image.thumb ?? idea.image.display }} style={styles.image} />
            <Text variant="caption" numberOfLines={1}>
              {idea.professional.display_name}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const TILE = 120;

const styles = StyleSheet.create({
  wrap: { gap: space[8] },
  row: { gap: space[12] },
  tile: { width: TILE, gap: space[4] },
  image: {
    width: TILE,
    height: TILE,
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
});
