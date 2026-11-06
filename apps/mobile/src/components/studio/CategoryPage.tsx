import type { RoomType, StudioCategoryPage, StudioFeedItem } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { track } from '@/lib/analytics';
import { ApiError, NetworkError } from '@/lib/api';
import { studioApi, studioItemHref } from '@/lib/studio';
import { color, radius, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { FilterChips } from '../canvas/FilterChips';
import { MasonryGrid, type MasonryItem, type MasonryStatus } from '../canvas/MasonryGrid';
import { PushedScreen } from '../PushedScreen';
import { Text } from '../Text';
import { STUDIO } from './copy';
import { feedItem } from './DesignTile';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; page: StudioCategoryPage }
  | { kind: 'gone' }
  | { kind: 'error' };

/**
 * ST-04 Category page (TC-4b, D-TC-68; UI spec 2.4): a landing page per Studio category, reached
 * by its link `tatva://studio/category/{slug}`. The header is the category name in Spectral 26
 * (title 1, a heading for screen readers) and its one-line descriptor, then room chips from the
 * category's rooms, then the mixed feed from `GET /studio/feed?category=` in the MasonryGrid named
 * after the category. States: a skeleton header; loaded; empty ("No designs in {category} yet",
 * room chips disabled); unavailable on a 404 (the ST-02 "gone" pattern, back to the Studio); an
 * error with Try again. `studio_category_opened` carries the category id and `from` (`link`, or
 * `detail` from ST-02's "See all", D-TC-87) once per load: ids and enums only.
 */
export function CategoryPage({
  slug,
  from = 'link',
}: {
  slug: string;
  /** Where ST-04 was opened from: a link, or ST-02's "See all" (TC-5b, D-TC-87). */
  from?: 'link' | 'detail';
}) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [room, setRoom] = useState<RoomType | null>(null);
  const [items, setItems] = useState<StudioFeedItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<MasonryStatus>('loading');
  const [offline, setOffline] = useState(false);
  const seq = useRef(0);
  const feedSeq = useRef(0);
  const loadingMore = useRef(false);
  /** The category this page last reported opening, so a retry never sends a second event. */
  const opened = useRef<string | null>(null);

  useEffect(() => {
    const mine = ++seq.current;
    studioApi.categoryPage(slug).then(
      (page) => {
        if (mine !== seq.current) return;
        setLoad({ kind: 'ready', page });
        if (opened.current !== page.id) {
          opened.current = page.id;
          track('studio_category_opened', { category_id: page.id, from }, 'ST-04');
        }
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        const gone = err instanceof ApiError && (err.status === 404 || err.code === 'NOT_FOUND');
        setLoad({ kind: gone ? 'gone' : 'error' });
      },
    );
  }, [slug, attempt, from]);

  const ready = load.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    const mine = ++feedSeq.current;
    studioApi.categoryFeed({ category: slug, rooms: room ? [room] : [] }).then(
      (page) => {
        if (mine !== feedSeq.current) return;
        setItems(page.data);
        setCursor(page.next_cursor);
        setOffline(false);
        setStatus(page.data.length === 0 ? 'empty' : page.next_cursor ? 'loaded' : 'end');
      },
      (err: unknown) => {
        if (mine !== feedSeq.current) return;
        setOffline(err instanceof NetworkError);
        setStatus('error');
      },
    );
  }, [ready, slug, room, attempt]);

  const restart = () => {
    loadingMore.current = false;
    setItems([]);
    setCursor(null);
    setStatus('loading');
  };
  const retry = () => {
    restart();
    if (load.kind !== 'ready') setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  };
  const pickRoom = (id: string) => {
    restart();
    setRoom((r) => (r === id ? null : (id as RoomType)));
  };

  const more = useCallback(() => {
    if (!cursor || loadingMore.current || status !== 'loaded') return;
    const mine = feedSeq.current;
    loadingMore.current = true;
    studioApi.categoryFeed({ category: slug, rooms: room ? [room] : [] }, cursor).then(
      (page) => {
        loadingMore.current = false;
        if (mine !== feedSeq.current) return;
        setItems((shown) => {
          const seen = new Set(shown.map((d) => d.design.id));
          return [...shown, ...page.data.filter((d) => !seen.has(d.design.id))];
        });
        setCursor(page.next_cursor);
        setStatus(page.next_cursor ? 'loaded' : 'end');
      },
      (err: unknown) => {
        loadingMore.current = false;
        if (mine !== feedSeq.current) return;
        setOffline(err instanceof NetworkError);
        setStatus('error');
      },
    );
  }, [cursor, room, slug, status]);

  const grid: MasonryItem[] = useMemo(
    () =>
      items.map((item) =>
        feedItem(item, {
          onPress: () => {
            track('studio_design_opened', { design_id: item.design.id, from: 'feed' }, 'ST-04');
            router.push(studioItemHref(item));
          },
          saved: false,
        }),
      ),
    [items],
  );

  if (load.kind === 'gone' || load.kind === 'error') {
    const gone = load.kind === 'gone';
    return (
      <PushedScreen title={STUDIO.title} center>
        <View style={s.state}>
          <Text variant="title2" style={s.centre}>
            {gone ? STUDIO.categoryGone : STUDIO.categoryLoadError}
          </Text>
          {gone ? (
            <Text variant="body" tone="secondary" style={s.centre}>
              {STUDIO.categoryGoneBody}
            </Text>
          ) : null}
          <Button
            label={gone ? STUDIO.backToStudio : STUDIO.tryAgain}
            variant="secondary"
            onPress={gone ? () => router.replace('/studio') : retry}
          />
        </View>
      </PushedScreen>
    );
  }

  const page = load.kind === 'ready' ? load.page : null;
  // With no design at all the room chips have nothing to narrow, so they are drawn disabled.
  const nothing = status === 'empty' && room === null;
  const header = page ? (
    <View style={s.header}>
      <View style={s.inset}>
        <Text variant="title1" accessibilityRole="header">
          {page.name}
        </Text>
        {page.descriptor ? (
          <Text variant="body" tone="secondary">
            {page.descriptor}
          </Text>
        ) : null}
      </View>
      {/* A one-room category has nothing for a room chip to narrow, so it shows none. */}
      {page.rooms.length > 1 ? (
        <FilterChips
          variant="room"
          group={STUDIO.categoryRooms(page.name)}
          chips={page.rooms.map((r) => ({ id: r, label: ROOM_LABEL[r] }))}
          selected={room ? [room] : []}
          disabled={nothing}
          onToggle={pickRoom}
        />
      ) : null}
    </View>
  ) : (
    <View
      style={[s.header, s.inset]}
      accessibilityLabel="Loading"
      accessibilityState={{ busy: true }}
      testID="category-header-skeleton"
    >
      <View style={[s.bone, s.boneTitle]} />
      <View style={[s.bone, s.boneLine]} />
    </View>
  );

  let body;
  if (page && status === 'empty') {
    body = (
      <ScrollView contentContainerStyle={s.scroll}>
        {header}
        <View style={[s.state, s.inset]}>
          <Text variant="title3" accessibilityLiveRegion="polite">
            {STUDIO.categoryEmpty(page.name)}
          </Text>
          <Text variant="body" tone="secondary">
            {STUDIO.categoryEmptyBody}
          </Text>
          <View style={s.start}>
            <Button
              label={STUDIO.backToStudio}
              variant="secondary"
              fullWidth={false}
              onPress={() => router.replace('/studio')}
            />
          </View>
        </View>
      </ScrollView>
    );
  } else {
    body = (
      <MasonryGrid
        items={grid}
        status={page ? status : 'loading'}
        listLabel={page ? STUDIO.listFor(page.name) : STUDIO.list}
        header={header}
        offline={offline}
        onEndReached={more}
        onRetry={items.length > 0 ? more : retry}
        emptyVariant="empty"
        emptyReason="no_results"
      />
    );
  }

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" title={STUDIO.title} />
      {body}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  header: { gap: space[12], paddingBottom: space[16] },
  inset: { paddingHorizontal: size.gutter, gap: space[4] },
  scroll: { paddingBottom: space[24] },
  state: { gap: space[12] },
  centre: { textAlign: 'center' },
  start: { alignItems: 'flex-start' },
  bone: { borderRadius: radius.xs, backgroundColor: color.bgSunken },
  boneTitle: { height: space[32], width: '60%' },
  boneLine: { height: space[12], width: '80%' },
});
