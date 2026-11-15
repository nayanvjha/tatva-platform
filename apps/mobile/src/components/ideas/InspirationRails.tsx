import type { Idea } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { ideasApi } from '@/lib/ideas';
import { color, radius, space } from '@/theme';

/** EC-007 rail words. PROPOSED. */
export const RAILS_COPY = {
  recent: 'Recently viewed',
  recentSub: 'Only you see this',
  clear: 'Clear',
  trending: 'Trending',
  trendingSub: (days: number) => `Saved or opened by many people in the last ${days} days`,
} as const;

/**
 * EC-007 (EC-I-01): "Recently viewed" (the member's own, newest first, with Clear) and "Trending"
 * (what the most different people saved or opened lately) above the Ideas feed. Each rail is left
 * out when it has nothing to show, so nothing is padded and no count is invented.
 */
export function InspirationRails({ signedIn, offline }: { signedIn: boolean; offline: boolean }) {
  const [recent, setRecent] = useState<Idea[]>([]);
  const [trending, setTrending] = useState<{ data: Idea[]; days: number }>({ data: [], days: 0 });
  useEffect(() => {
    if (offline) return;
    let live = true;
    if (signedIn)
      ideasApi.recentlyViewed().then(
        (r) => live && setRecent(r.data),
        () => live && setRecent([]),
      );
    ideasApi.trending().then(
      (t) => live && setTrending({ data: t.data, days: t.window_days }),
      () => live && setTrending({ data: [], days: 0 }),
    );
    return () => {
      live = false;
    };
  }, [signedIn, offline]);
  const clear = () => {
    const before = recent;
    setRecent([]);
    ideasApi.clearRecentlyViewed().catch(() => setRecent(before));
  };
  if (recent.length === 0 && trending.data.length === 0) return null;
  return (
    <View style={styles.wrap}>
      {recent.length > 0 ? (
        <Rail
          testID="ideas-recent"
          title={RAILS_COPY.recent}
          sub={RAILS_COPY.recentSub}
          ideas={recent}
          action={
            <Button
              label={RAILS_COPY.clear}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={clear}
            />
          }
        />
      ) : null}
      {trending.data.length > 0 ? (
        <Rail
          testID="ideas-trending"
          title={RAILS_COPY.trending}
          sub={RAILS_COPY.trendingSub(trending.days)}
          ideas={trending.data}
        />
      ) : null}
    </View>
  );
}

function Rail({
  title,
  sub,
  ideas,
  action,
  testID,
}: {
  title: string;
  sub: string;
  ideas: Idea[];
  action?: React.ReactNode;
  testID: string;
}) {
  return (
    <View style={styles.rail} testID={testID}>
      <View style={styles.head}>
        <View style={styles.flex}>
          <Text variant="title3" accessibilityRole="header">
            {title}
          </Text>
          <Text variant="caption" tone="tertiary">
            {sub}
          </Text>
        </View>
        {action}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        accessibilityRole="list"
        accessibilityLabel={title}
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
  wrap: { gap: space[16] },
  rail: { gap: space[8] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  row: { gap: space[12] },
  tile: { width: TILE, gap: space[4] },
  image: {
    width: TILE,
    height: TILE,
    borderRadius: radius.tile,
    backgroundColor: color.bgSubtle,
  },
});
