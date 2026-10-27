import type { Idea, IdeaList, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Search } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { FilterChips } from '@/components/canvas/FilterChips';
import { IdeaTile } from '@/components/canvas/IdeaTile';
import { MasonryGrid, type MasonryItem, type MasonryStatus } from '@/components/canvas/MasonryGrid';
import { FeedScopeLine } from '@/components/canvas/FeedScopeLine';
import { PreferencePicker } from '@/components/canvas/PreferencePicker';
import { useSaveToBoard } from '@/components/canvas/SaveToBoard';
import { track, useScreenViewed } from '@/lib/analytics';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import {
  hasPrefs,
  markAsked,
  savePrefs,
  setShowEverything,
  usePreferences,
} from '@/lib/canvas-prefs';
import { NetworkError } from '@/lib/api';
import {
  appendPage,
  ideasApi,
  ideasSearchSession,
  loadFirstPage,
  tileUri,
  withoutChip,
  type IdeaQuery,
  type IdeasSearchState,
} from '@/lib/ideas';
import { color, radius, size, space } from '@/theme';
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
  useScreenViewed('C-01');
  const { state: auth } = useAuth();
  const prefs = usePreferences(auth.kind === 'signed_in' ? auth.me.active_role : null);
  const [prefStyles, setPrefStyles] = useState<Style[] | null>(null);
  const [prefStylesFailed, setPrefStylesFailed] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [room, setRoom] = useState<RoomType | null>(null);
  const [styleSlugs, setStyleSlugs] = useState<string[]>([]);
  const [styles, setStyles] = useState<Style[]>([]);
  const [items, setItems] = useState<Idea[]>([]);
  const [meta, setMeta] = useState<IdeaList['meta']>({
    thin_supply: false,
    styles_active: false,
    scope: null,
    widened: false,
  });
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<MasonryStatus>('loading');
  const [offline, setOffline] = useState(false);
  const loading = useRef(false);
  const saver = useSaveToBoard('/canvas');
  const [search, setSearch] = useState<IdeasSearchState | null>(ideasSearchSession.get());
  useEffect(
    () =>
      ideasSearchSession.subscribe((next) => {
        // A new search or a cleared one starts again from the skeleton (set in the event).
        setStatus('loading');
        setItems([]);
        setSearch(next);
      }),
    [],
  );

  // MB-7: preferences narrow the feed (prefs=1); room and style chips still filter on top.
  const query: IdeaQuery = useMemo(
    () => ({ rooms: room ? [room] : [], styles: styleSlugs, prefs: prefs.active }),
    [room, styleSlugs, prefs.active],
  );

  useEffect(() => {
    if (!prefs.enabled || prefStyles !== null) return;
    void ideasApi.styles().then(
      (s) => setPrefStyles(s.data),
      () => setPrefStylesFailed(true),
    );
  }, [prefs.enabled, prefStyles]);

  const load = useCallback(() => {
    loading.current = true;
    if (search) {
      // A search (MB-5): pages come from POST /ideas/search with the cursor in the body.
      return ideasApi
        .search(search.q, search.filters)
        .then(
          (r) => {
            setItems(r.data);
            setMeta({
              thin_supply: false,
              styles_active: r.meta.styles_active,
              scope: null,
              widened: false,
            });
            setCursor(r.next_cursor);
            setOffline(false);
            setStatus(r.data.length === 0 ? 'empty' : r.next_cursor ? 'loaded' : 'end');
          },
          (err: unknown) => {
            setOffline(err instanceof NetworkError);
            setStatus('error');
          },
        )
        .finally(() => {
          loading.current = false;
        });
    }
    return loadFirstPage(query)
      .then(
        (first) => {
          setItems(first.value.data);
          setMeta(first.value.meta);
          if (!first.fromCache) {
            track(
              'canvas_feed_viewed',
              {
                prefs_active: first.value.meta.scope !== null && !first.value.meta.widened,
                widened: first.value.meta.widened,
              },
              'C-01',
            );
          }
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
  }, [query, search]);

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
      const page = search
        ? await ideasApi.search(search.q, search.filters, cursor)
        : await ideasApi.list(query, cursor);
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
          sample={idea.is_sample}
          width={width}
          onPress={() => {
            track('idea_opened', { idea_id: idea.id, from: search ? 'search' : 'feed' }, 'C-01');
            router.push(`/ideas/${idea.id}`);
          }}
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

  const showStyles = !search && meta.styles_active && !meta.thin_supply && styles.length > 0;
  const searchRow = (
    <Pressable
      accessibilityRole="search"
      accessibilityLabel={IDEAS.searchLabel}
      onPress={() => router.push('/canvas/search')}
      style={styles_.searchRow}
      testID="ideas-search-entry"
    >
      <Search size={20} color={color.textSecondary} />
      <Text variant="body" tone="secondary" numberOfLines={1}>
        {search ? search.q : IDEAS.searchPlaceholder}
      </Text>
    </Pressable>
  );
  const searchBlock = search ? (
    <View style={styles_.searchBlock}>
      <Text variant="small">{IDEAS.showingFor(search.q)}</Text>
      {search.chips.length > 0 ? (
        <FilterChips
          variant="search"
          chips={search.chips.map((c) => ({
            id: `${c.kind}:${c.slug}`,
            label: IDEAS.removeChip(c.label),
          }))}
          selected={search.chips.map((c) => `${c.kind}:${c.slug}`)}
          onToggle={(id) => {
            const chip = search.chips.find((c) => `${c.kind}:${c.slug}` === id);
            if (chip) ideasSearchSession.set(withoutChip(search, chip));
          }}
        />
      ) : null}
      <Button
        label={IDEAS.clearSearch}
        variant="tertiary"
        onPress={() => ideasSearchSession.set(null)}
      />
    </View>
  ) : null;
  const prefLabels = [
    ...prefs.prefs.room_types.map((r) => ROOM_LABEL[r]),
    ...prefs.prefs.style_ids
      .map((id) => prefStyles?.find((s) => s.id === id)?.name)
      .filter((n): n is string => !!n),
  ];
  const scopeLine =
    prefs.enabled && hasPrefs(prefs.prefs) && !search ? (
      <FeedScopeLine
        labels={prefLabels}
        showingEverything={prefs.showEverything}
        widened={meta.widened}
        onShowEverything={() => {
          restart();
          setShowEverything(true);
        }}
        onUseMine={() => {
          restart();
          setShowEverything(false);
        }}
      />
    ) : null;
  const header = (
    <View style={styles_.filters}>
      {top}
      {searchRow}
      {searchBlock}
      {scopeLine}
      {search ? null : (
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
      )}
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

  const filtered = search !== null || room !== null || styleSlugs.length > 0;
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
          ideasSearchSession.set(null);
        }}
      />
      {saver.sheet}
      <PreferencePicker
        visible={prefs.ask}
        initial={prefs.prefs}
        styles={prefStyles}
        stylesFailed={prefStylesFailed}
        saving={savingPrefs}
        onSkip={() => void markAsked()}
        onSave={(next) => {
          setSavingPrefs(true);
          restart();
          void savePrefs(next)
            .then(() => markAsked())
            .catch(() => undefined)
            .finally(() => setSavingPrefs(false));
        }}
      />
    </>
  );
}

const styles_ = StyleSheet.create({
  filters: { gap: space[8], paddingHorizontal: size.gutter, paddingBottom: space[12] },
  searchRow: {
    minHeight: size.target,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    paddingHorizontal: space[16],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: 1,
    borderColor: color.borderSubtle,
  },
  searchBlock: { gap: space[8] },
});
