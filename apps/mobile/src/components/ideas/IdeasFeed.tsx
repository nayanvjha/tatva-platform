import type { Idea, IdeaList, IdeasSearchFilters, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SlidersHorizontal } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { RemovableChip } from '@/components/Display';
import { IconButton } from '@/components/IconButton';
import { SearchField } from '@/components/SearchField';
import { useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { CanvasHero } from '@/components/canvas/CanvasHero';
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
  appliedChips,
  feedQueryFor,
  filterCount,
  ideasApi,
  ideasSearchSession,
  isFilterOnly,
  loadFirstPage,
  removeApplied,
  tileUri,
  type IdeaQuery,
  type IdeasSearchState,
} from '@/lib/ideas';
import { color, size, space } from '@/theme';
import { IDEAS } from './copy';
import { FilterSheet } from './FilterSheet';
import { OrderLine } from './OrderLine';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];
const ALL = 'all';
/** Scroll distance that counts as a direction change for the sticky chip row. */
const SCROLL_SLOP = 4;

/** "Kavya Rao" to "Kavya R." (prompt 61 short-name rule). */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? name;
  return `${parts[0]} ${parts[parts.length - 1]!.charAt(0)}.`;
}

/**
 * C-01 Ideas feed (MB-4, prompt 60 section 60.5; tatva-canvas C-01): with `hero` the editorial
 * hero and its rule, then the Ideas and Boards `segments`, the search row with the Filters button
 * and its count badge, the results summary of an active search, room chips starting with "All"
 * (one room at a time), style chips only while a style is active and the supply is not thin, the
 * "How ideas are ordered" line, then the masonry grid of eligible photos in the published order
 * with a designed end of feed, the thin-supply notice, error and offline states. The next page is
 * asked for about two screens early (the grid's end threshold). Save opens C-04 while boards are
 * on; otherwise tiles carry no save control.
 *
 * The feed is the screen's one list, so the hero scrolls with it. Once the segments reach the top
 * a pinned copy of the segments and search row takes their place (the sheet's sticky block, kept
 * outside the windowed list so it stays robust); the room chips join it on any upward scroll and
 * leave on the way down. `onStuckChange` tells the tab, whose AppBar then gains its rule and the
 * word "Canvas". Offline the hero actions, search, filters and chips are disabled with a reason.
 */
export function IdeasFeed({
  hero = false,
  segments,
  onStuckChange,
}: {
  hero?: boolean;
  segments?: ReactNode;
  onStuckChange?: (stuck: boolean) => void;
} = {}) {
  const flags = useAppFlags();
  const connOffline = useOffline();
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
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [chipsUp, setChipsUp] = useState(false);
  const stickAt = useRef(0);
  const lastY = useRef(0);
  const loading = useRef(false);
  /** Pages read in this feed or search, for `ideas_end_reached`. */
  const pages = useRef(1);
  /** Each first-page load takes a number; an answer for an older one is dropped (filters moved on). */
  const seq = useRef(0);
  /** Bumped by every restart, so a restart always reloads, even when the query did not change. */
  const [reloadKey, setReloadKey] = useState(0);
  const saver = useSaveToBoard('/canvas');
  const [search, setSearch] = useState<IdeasSearchState | null>(ideasSearchSession.get());
  useEffect(
    () =>
      ideasSearchSession.subscribe((next) => {
        // A new search or a cleared one starts again from the skeleton (set in the event).
        setStatus('loading');
        setItems([]);
        setStuck(false);
        setReloadKey((k) => k + 1);
        setSearch(next);
      }),
    [],
  );

  // MB-7: preferences narrow the feed (prefs=1); room and style chips still filter on top.
  // A filters-only search (no text) is read from the feed: POST /ideas/search needs text.
  const textSearch = search && !isFilterOnly(search) ? search : null;
  const query: IdeaQuery = useMemo(
    () =>
      search && isFilterOnly(search)
        ? feedQueryFor(search.filters)
        : { rooms: room ? [room] : [], styles: styleSlugs, prefs: prefs.active },
    [search, room, styleSlugs, prefs.active],
  );

  useEffect(() => {
    if (!prefs.enabled || prefStyles !== null) return;
    void ideasApi.styles().then(
      (s) => setPrefStyles(s.data),
      () => setPrefStylesFailed(true),
    );
  }, [prefs.enabled, prefStyles]);

  const load = useCallback(() => {
    const mine = ++seq.current;
    const current = () => mine === seq.current;
    // Only the newest load may clear the flag; an older call finishing late leaves it alone.
    const done = () => {
      if (current()) loading.current = false;
    };
    loading.current = true;
    pages.current = 1;
    if (textSearch) {
      // A search (MB-5): pages come from POST /ideas/search with the cursor in the body.
      return ideasApi
        .search(textSearch.q, textSearch.filters)
        .then(
          (r) => {
            if (!current()) return;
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
            if (!current()) return;
            setOffline(err instanceof NetworkError);
            setStatus('error');
          },
        )
        .finally(done);
    }
    return loadFirstPage(query)
      .then(
        (first) => {
          if (!current()) return;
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
          setCachedAt(first.fromCache ? first.loadedAt : null);
          setStatus(
            first.value.data.length === 0 ? 'empty' : first.value.next_cursor ? 'loaded' : 'end',
          );
        },
        (err: unknown) => {
          if (!current()) return;
          setOffline(err instanceof NetworkError);
          setStatus('error');
        },
      )
      .finally(done);
  }, [query, textSearch]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  /** A filter change or a retry starts again from the skeleton (set in the event, not the effect). */
  const restart = () => {
    setStatus('loading');
    setItems([]);
    setStuck(false);
    setReloadKey((k) => k + 1);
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
    const mine = seq.current;
    try {
      const page = textSearch
        ? await ideasApi.search(textSearch.q, textSearch.filters, cursor)
        : await ideasApi.list(query, cursor);
      // A restart while this page was on its way: the page belongs to the old feed.
      if (mine !== seq.current) return;
      setItems((shown) => appendPage(shown, page.data));
      setCursor(page.next_cursor);
      setStatus(page.next_cursor ? 'loaded' : 'end');
      pages.current += 1;
      // A2 (D-A2-04): the person scrolled to the designed end; the number of pages only.
      if (!page.next_cursor) {
        track(
          'ideas_end_reached',
          { scope: textSearch ? 'search' : 'feed', pages: pages.current },
          textSearch ? 'C-03' : 'C-01',
        );
      }
    } catch (err) {
      if (err instanceof NetworkError) setOffline(true);
    } finally {
      if (mine === seq.current) loading.current = false;
    }
  };

  const fromSearch = search !== null;
  const saveOpen = saver.open;
  const saved = saver.saved;
  // Built once per page of results, so scroll state (the pinned chips) never rebuilds the grid.
  const grid: MasonryItem[] = useMemo(
    () =>
      items.map((idea) => {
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
                track(
                  'idea_opened',
                  { idea_id: idea.id, from: fromSearch ? 'search' : 'feed' },
                  'C-01',
                );
                router.push(`/ideas/${idea.id}`);
              }}
              onSave={
                flags.boards
                  ? () =>
                      saveOpen({
                        portfolioImageId: idea.id,
                        roomType: idea.room_type,
                        imageUrl: tileUri(idea.image),
                      })
                  : undefined
              }
              saved={saved.has(idea.id)}
            />
          ),
        };
      }),
    [items, flags.boards, fromSearch, saveOpen, saved],
  );

  const off = connOffline || offline;
  const showStyles = !search && meta.styles_active && !meta.thin_supply && styles.length > 0;
  const applied = search ? appliedChips(search) : [];
  const badge = search ? applied.length : (room ? 1 : 0) + styleSlugs.length;
  // The sheet opens on the search's filters, or on the room and styles chosen on C-01.
  const sheetInitial: IdeasSearchFilters = search
    ? search.filters
    : { ...(room ? { room: [room] } : {}), ...(styleSlugs.length ? { style: styleSlugs } : {}) };

  const applyFilters = (filters: IdeasSearchFilters, labels: Record<string, string>) => {
    setFiltersOpen(false);
    restart();
    setRoom(null);
    setStyleSlugs([]);
    if (textSearch) {
      // The understood chips come from the text alone, so they stay as they are.
      ideasSearchSession.set({ ...textSearch, filters, labels });
    } else if (filterCount(filters) > 0) {
      ideasSearchSession.set({ q: '', filters, chips: [], residual: '', labels });
    } else {
      ideasSearchSession.set(null);
    }
  };

  const searchRow = (
    <View style={styles_.searchRow}>
      <View style={styles_.searchField}>
        <SearchField
          value=""
          onChangeText={() => undefined}
          label={IDEAS.searchLabel}
          placeholder={textSearch ? textSearch.q : IDEAS.searchPlaceholder}
          disabled={off}
          disabledReason={off ? IDEAS.searchOfflineShort : undefined}
          onPressLink={() => router.push('/canvas/search')}
        />
      </View>
      <IconButton
        icon={SlidersHorizontal}
        label={badge > 0 ? IDEAS.filtersSelected(badge) : IDEAS.filters}
        badge={badge}
        disabled={off}
        onPress={() => setFiltersOpen(true)}
      />
    </View>
  );
  const summary = search ? (
    <View style={styles_.summary}>
      <Text variant="small" accessibilityRole="text" accessibilityLiveRegion="polite">
        {textSearch ? IDEAS.showingFor(textSearch.q) : IDEAS.showingWith(applied.length)}
      </Text>
      <View style={styles_.applied}>
        {applied.map((c) => (
          <RemovableChip
            key={c.id}
            label={c.label}
            onRemove={() => ideasSearchSession.set(removeApplied(search, c.id))}
          />
        ))}
        <Button
          label={applied.length > 0 ? IDEAS.clearAll : IDEAS.clearSearch}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => ideasSearchSession.set(null)}
        />
      </View>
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
      <View style={styles_.padded}>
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
      </View>
    ) : null;
  const roomChips = search ? null : (
    <FilterChips
      variant="room"
      chips={[
        { id: ALL, label: IDEAS.allRooms },
        ...ROOMS.map((r) => ({ id: r, label: ROOM_LABEL[r] })),
      ]}
      selected={room ? [room] : [ALL]}
      disabled={off}
      onToggle={(id) => {
        const next = id === ALL || id === room ? null : (id as RoomType);
        if (next === room) return;
        restart();
        setRoom(next);
      }}
    />
  );
  const pinned = (
    <View style={styles_.pinnedBody}>
      {segments ? <View style={styles_.padded}>{segments}</View> : null}
      <View style={styles_.padded}>{searchRow}</View>
    </View>
  );
  const header = (
    <View style={styles_.header}>
      {hero ? <CanvasHero offline={off} /> : null}
      <View
        testID="ideas-stick-anchor"
        onLayout={(e: LayoutChangeEvent) => {
          stickAt.current = e.nativeEvent.layout.y;
        }}
      >
        {pinned}
      </View>
      {summary}
      {scopeLine}
      {roomChips}
      {showStyles ? (
        <FilterChips
          variant="style"
          chips={styles.map((s) => ({ id: s.slug, label: s.name }))}
          selected={styleSlugs}
          maxSelected={2}
          disabled={off}
          onToggle={(id) => {
            restart();
            setStyleSlugs((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
          }}
        />
      ) : null}
      <OrderLine updatedAt={cachedAt} />
    </View>
  );

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    // The pinned copy has 8 above it, so it takes over 8 before the block reaches the top.
    setStuck(y > stickAt.current - space[8]);
    const dy = y - lastY.current;
    if (Math.abs(dy) >= SCROLL_SLOP) {
      setChipsUp(dy < 0);
      lastY.current = y;
    }
  };
  // The pinned block shows only over a scrolled grid; a reload starts at the top again.
  const showPinned = stuck && items.length > 0;
  useEffect(() => {
    onStuckChange?.(showPinned);
  }, [showPinned, onStuckChange]);

  const filtered = search !== null || room !== null || styleSlugs.length > 0;
  const emptyVariant = meta.thin_supply && !filtered ? 'thin_supply' : 'empty';
  const clearAll = () => {
    restart();
    setRoom(null);
    setStyleSlugs([]);
    ideasSearchSession.set(null);
  };
  const browse = () => router.push('/discover/results');
  // End of feed and thin supply lead with Browse professionals (Clear filters second when
  // filtered); "No ideas match these filters" leads with Clear filters, Browse second.
  const leadsWithBrowse =
    status === 'end' || (status === 'empty' && emptyVariant === 'thin_supply');
  return (
    <View style={styles_.feed}>
      {/* The header stays in the list in every state, so the hero and chips never remount. */}
      <MasonryGrid
        items={grid}
        status={status}
        listLabel={room ? IDEAS.listFor(ROOM_LABEL[room]) : IDEAS.list}
        header={header}
        offline={offline}
        onScroll={onScroll}
        onEndReached={() => void more()}
        onRetry={restart}
        emptyVariant={emptyVariant}
        emptyReason="no_results"
        endRoom={room ? ROOM_LABEL[room] : undefined}
        filtered={filtered}
        onEmptyAction={leadsWithBrowse ? browse : clearAll}
        onEmptySecondary={leadsWithBrowse ? (filtered ? clearAll : undefined) : browse}
      />
      {showPinned ? (
        <View style={styles_.pinned} testID="ideas-pinned">
          {pinned}
          {chipsUp ? roomChips : null}
        </View>
      ) : null}
      {filtersOpen ? (
        <FilterSheet
          q={textSearch?.q ?? ''}
          initial={sheetInitial}
          offline={off}
          onClose={() => setFiltersOpen(false)}
          onApply={applyFilters}
        />
      ) : null}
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
    </View>
  );
}

const styles_ = StyleSheet.create({
  feed: { flex: 1 },
  // The sheet's x-cv: 12 between blocks; chips run edge to edge with their own gutter.
  header: { gap: space[12], paddingBottom: space[16] },
  padded: { paddingHorizontal: size.gutter },
  pinnedBody: { gap: space[12] },
  pinned: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    gap: space[12],
    paddingTop: space[8],
    paddingBottom: space[12],
    backgroundColor: color.bgPage,
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  searchRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  searchField: { flex: 1 },
  summary: { gap: space[8], paddingHorizontal: size.gutter },
  applied: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[8] },
});
