import type { Idea, IdeaList, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { FilterChips } from '@/components/canvas/FilterChips';
import { IdeaTile } from '@/components/canvas/IdeaTile';
import { MasonryGrid, type MasonryItem, type MasonryStatus } from '@/components/canvas/MasonryGrid';
import { useSaveToBoard } from '@/components/canvas/SaveToBoard';
import { useAppFlags } from '@/lib/boards';
import { NetworkError } from '@/lib/api';
import { appendPage, ideasApi, loadFirstPage, tileUri, type IdeaQuery } from '@/lib/ideas';
import { size, space } from '@/theme';
import { IDEAS } from './copy';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];

/** "Kavya Rao" to "Kavya R." (prompt 61 short-name rule). */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? name;
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0)}.`;
}

/**
 * C-01 Ideas feed (MB-4, prompt 60 section 60.5): the masonry grid of eligible photos in the
 * published order, room chips (one at a time), style chips only while a style is active and the
 * supply is not thin, a designed end of feed, the thin-supply notice, error and offline states.
 * The next page is asked for about two screens early (the grid's end threshold). Save opens C-04
 * while boards are on; otherwise tiles carry no save control. `top` (the tab's title and segment
 * control) scrolls with the feed, since the feed is the screen's one list.
 */
export function IdeasFeed({ top }: { top?: ReactNode } = {}) {
  const flags = useAppFlags();
  const [room, setRoom] = useState<RoomType | null>(null);
  const [styleSlugs, setStyleSlugs] = useState<string[]>([]);
  const [styles, setStyles] = useState<Style[]>([]);
  const [items, setItems] = useState<Idea[]>([]);
  const [meta, setMeta] = useState<IdeaList['meta']>({ thin_supply: false, styles_active: false });
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<MasonryStatus>('loading');
  const [offline, setOffline] = useState(false);
  const loading = useRef(false);
  const saver = useSaveToBoard('/canvas');

  const query: IdeaQuery = useMemo(
    () => ({ rooms: room ? [room] : [], styles: styleSlugs }),
    [room, styleSlugs],
  );

  const load = useCallback(() => {
    loading.current = true;
    return loadFirstPage(query)
      .then(
        (first) => {
          setItems(first.value.data);
          setMeta(first.value.meta);
          setCursor(first.fromCache ? null : first.value.next_cursor);
          setOffline(first.fromCache);
          setStatus(
            first.value.data.length === 0 ? 'empty' : first.value.next_cursor ? 'loaded' : 'end',
          );
        },
        (err: unknown) => {
          setOffline(err instanceof NetworkError);
          setStatus('error');
        },
      )
      .finally(() => {
        loading.current = false;
      });
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  /** A filter change or a retry starts again from the skeleton (set in the event, not the effect). */
  const restart = () => {
    setStatus('loading');
    setItems([]);
  };

  useEffect(() => {
    if (!meta.styles_active) return;
    void ideasApi
      .styles()
      .then((s) => setStyles(s.data))
      .catch(() => setStyles([]));
  }, [meta.styles_active]);

  const more = async () => {
    if (loading.current || !cursor || status !== 'loaded') return;
    loading.current = true;
    try {
      const page = await ideasApi.list(query, cursor);
      setItems((shown) => appendPage(shown, page.data));
      setCursor(page.next_cursor);
      setStatus(page.next_cursor ? 'loaded' : 'end');
    } catch (err) {
      if (err instanceof NetworkError) setOffline(true);
    } finally {
      loading.current = false;
    }
  };

  const grid: MasonryItem[] = items.map((idea) => {
    const roomLabel = idea.room_type ? ROOM_LABEL[idea.room_type] : IDEAS.room;
    return {
      id: idea.id,
      aspect: idea.image.width && idea.image.height ? idea.image.width / idea.image.height : 1,
      render: ({ width }) => (
        <IdeaTile
          image={{
            uri: tileUri(idea.image),
            width: idea.image.width ?? 4,
            height: idea.image.height ?? 3,
            placeholderHash: idea.image.placeholder_hash,
          }}
          room={roomLabel}
          professional={shortName(idea.professional.display_name)}
          width={width}
          onPress={() => router.push(`/ideas/${idea.id}`)}
          onSave={
            flags.boards
              ? () => saver.open({ portfolioImageId: idea.id, roomType: idea.room_type })
              : undefined
          }
          saved={saver.saved.has(idea.id)}
        />
      ),
    };
  });

  const showStyles = meta.styles_active && !meta.thin_supply && styles.length > 0;
  const header = (
    <View style={styles_.filters}>
      {top}
      <FilterChips
        variant="room"
        chips={ROOMS.map((r) => ({ id: r, label: ROOM_LABEL[r] }))}
        selected={room ? [room] : []}
        maxSelected={1}
        onToggle={(id) => {
          restart();
          setRoom((cur) => (cur === id ? null : (id as RoomType)));
        }}
      />
      {showStyles ? (
        <FilterChips
          variant="style"
          chips={styles.map((s) => ({ id: s.slug, label: s.name }))}
          selected={styleSlugs}
          maxSelected={2}
          onToggle={(id) => {
            restart();
            setStyleSlugs((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
          }}
        />
      ) : null}
    </View>
  );

  const filtered = room !== null || styleSlugs.length > 0;
  return (
    <>
      {/* The grid draws its header only with tiles; with none the chips stay above the state. */}
      {items.length === 0 ? header : null}
      <MasonryGrid
        items={grid}
        status={status}
        listLabel={room ? IDEAS.listFor(ROOM_LABEL[room]) : IDEAS.list}
        header={items.length > 0 ? header : undefined}
        offline={offline}
        onEndReached={() => void more()}
        onRetry={() => {
          restart();
          void load();
        }}
        emptyVariant={meta.thin_supply && !filtered ? 'thin_supply' : 'empty'}
        emptyReason="no_results"
        endRoom={room ? ROOM_LABEL[room] : undefined}
        filtered={filtered}
        onEmptyAction={() => {
          restart();
          setRoom(null);
          setStyleSlugs([]);
        }}
      />
      {saver.sheet}
    </>
  );
}

const styles_ = StyleSheet.create({
  filters: { gap: space[8], paddingHorizontal: size.gutter, paddingBottom: space[12] },
});
