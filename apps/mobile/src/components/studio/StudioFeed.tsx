import { RoomType, type StudioCategory, type StudioFeedItem, type Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { SlidersHorizontal } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { track } from '@/lib/analytics';
import { NetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { HIDE_TOAST_MS, hideItem, useCanHide } from '@/lib/member-controls';
import { formatTime } from '@/lib/dates';
import { ideasApi, tileUri } from '@/lib/ideas';
import {
  loadStudioFirstPage,
  studioApi,
  studioItemHref,
  useRealProjects,
  type StudioQuery,
} from '@/lib/studio';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Switch } from '../Choice';
import { FilterChips } from '../canvas/FilterChips';
import { MasonryGrid, type MasonryItem, type MasonryStatus } from '../canvas/MasonryGrid';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { MEMBER } from '../community/copy';
import { TileMenu } from '../community/TileMenu';
import { BottomSheet, useToast } from '../Overlays';
import { SearchField } from '../SearchField';
import { Text } from '../Text';
import { STUDIO } from './copy';
import { feedItem } from './DesignTile';

const ALL = '__all';
const ROOM_CHIPS = RoomType.options.map((r) => ({ id: r, label: ROOM_LABEL[r] }));

/**
 * ST-01 Studio feed (28-DESIGN-STUDIO doc 08): an intro line, the Studio category chips ("All"
 * first), a Filters sheet for room and style, and the MasonryGrid of designs from
 * `GET /studio/feed` (TC3.3, D-TC-46) with its signed cursor: idea designs and library designs in
 * one published order. A tile opens ST-02 for its kind; an idea tile's bookmark saves the source
 * photo to a board through C-04 (DS-04) while `features.boards` is on; a library tile has its kind
 * tag and no bookmark (D-TC-49). Seed designs carry the "Sample" tag. A filter change starts again
 * from the first page; an answer for an older filter set is dropped.
 */
export function StudioFeed() {
  const flags = useAppFlags();
  const [categories, setCategories] = useState<StudioCategory[]>([]);
  const [styles, setStyles] = useState<Style[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [rooms, setRooms] = useState<RoomType[]>([]);
  const [styleSlugs, setStyleSlugs] = useState<string[]>([]);
  const [draftRooms, setDraftRooms] = useState<RoomType[]>([]);
  const [draftStyles, setDraftStyles] = useState<string[]>([]);
  const [sheet, setSheet] = useState(false);
  const [items, setItems] = useState<StudioFeedItem[]>([]);
  // TC-6a (D-TC-93): "Not for me" from the tile menu, for a signed-in member while the community is on.
  const { state: auth } = useAuth();
  const canHide = useCanHide(auth.kind === 'signed_in');
  // TC-15 (D-EV-03): "Real projects only", remembered for a member, in memory for a guest.
  const real = useRealProjects(auth.kind === 'signed_in');
  const toast = useToast();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<MasonryStatus>('loading');
  const [offline, setOffline] = useState(false);
  /** When the offline copy shown was saved (D-TC-17); null for a live page. */
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const seq = useRef(0);
  const loadingMore = useRef(false);
  const saver = useSaveToBoard('/studio');

  const query: StudioQuery = useMemo(
    () => ({ category, rooms, styles: styleSlugs, ...(real.on ? { realOnly: true } : {}) }),
    [category, rooms, styleSlugs, real.on],
  );

  useEffect(() => {
    void studioApi.categories().then(
      (c) => setCategories(c.data),
      () => setCategories([]),
    );
    void ideasApi.styles().then(
      (s) => setStyles(s.data),
      () => setStyles([]),
    );
  }, []);

  /** Bumped by a retry, so the first page reloads even when the query did not change. */
  const [reloadKey, setReloadKey] = useState(0);

  /** A filter change or a retry starts again from the skeleton (set in the event, not the effect). */
  const restart = useCallback(() => {
    loadingMore.current = false;
    setStatus('loading');
    setItems([]);
    setCursor(null);
  }, []);
  const retryFirst = () => {
    restart();
    setReloadKey((k) => k + 1);
  };

  useEffect(() => {
    const mine = ++seq.current;
    loadStudioFirstPage(query).then(
      (first) => {
        if (mine !== seq.current) return;
        const page = first.value;
        setItems(page.data);
        // The offline copy asks for no next page.
        setCursor(first.fromCache ? null : page.next_cursor);
        setOffline(first.fromCache);
        setCachedAt(first.fromCache ? first.loadedAt : null);
        setStatus(
          page.data.length === 0
            ? 'empty'
            : page.next_cursor && !first.fromCache
              ? 'loaded'
              : 'end',
        );
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setOffline(err instanceof NetworkError);
        setStatus('error');
      },
    );
  }, [query, reloadKey]);

  const more = useCallback(() => {
    if (!cursor || loadingMore.current || status !== 'loaded') return;
    const mine = seq.current;
    loadingMore.current = true;
    studioApi.feed(query, cursor).then(
      (page) => {
        loadingMore.current = false;
        if (mine !== seq.current) return;
        // A stable keyset never repeats; dropping a repeat anyway keeps the grid's keys unique.
        setItems((shown) => {
          const seen = new Set(shown.map((d) => d.design.id));
          return [...shown, ...page.data.filter((d) => !seen.has(d.design.id))];
        });
        setCursor(page.next_cursor);
        setStatus(page.next_cursor ? 'loaded' : 'end');
      },
      (err: unknown) => {
        loadingMore.current = false;
        if (mine !== seq.current) return;
        setOffline(err instanceof NetworkError);
        setStatus('error');
      },
    );
  }, [cursor, query, status]);

  const applied = (next: { category: string | null; rooms: RoomType[]; styles: string[] }) =>
    track(
      'studio_filter_applied',
      {
        category_set: next.category !== null,
        room_count: next.rooms.length,
        style_count: next.styles.length,
      },
      'ST-01',
    );

  const pickCategory = (id: string) => {
    const next = id === ALL || id === category ? null : id;
    if (next === category) return;
    restart();
    setCategory(next);
    applied({ category: next, rooms, styles: styleSlugs });
  };

  const openSheet = () => {
    setDraftRooms(rooms);
    setDraftStyles(styleSlugs);
    setSheet(true);
  };
  const applySheet = () => {
    setSheet(false);
    restart();
    setRooms(draftRooms);
    setStyleSlugs(draftStyles);
    applied({ category, rooms: draftRooms, styles: draftStyles });
  };
  const clearFilters = () => {
    restart();
    setRooms([]);
    setStyleSlugs([]);
    setDraftRooms([]);
    setDraftStyles([]);
    setSheet(false);
  };
  const toggle = <T extends string>(list: readonly T[], id: T): T[] =>
    list.includes(id) ? list.filter((v) => v !== id) : [...list, id];

  const filterCount = rooms.length + styleSlugs.length;
  const categoryName = categories.find((c) => c.slug === category)?.name;
  const saveOpen = saver.open;
  const saved = saver.saved;

  const grid: MasonryItem[] = useMemo(
    () =>
      items.map((item) => {
        const d = item.design;
        const idea = item.kind === 'idea_design' ? item.design.idea : null;
        return feedItem(item, {
          onPress: () => {
            track('studio_design_opened', { design_id: d.id, from: 'feed' }, 'ST-01');
            router.push(studioItemHref(item));
          },
          onSave:
            flags.boards && idea
              ? () =>
                  saveOpen({
                    portfolioImageId: idea.id,
                    roomType: idea.room_type,
                    imageUrl: tileUri(idea.image),
                    title: d.title,
                  })
              : undefined,
          saved: idea ? saved.has(idea.id) : false,
          onMore: canHide ? () => setMenuFor(d.id) : undefined,
        });
      }),
    [items, flags.boards, saveOpen, saved, canHide],
  );

  /** Optimistic removal; "Hidden. Undo" for 6 seconds puts the tile back where it was. */
  const notForMe = (designId: string) => {
    const index = items.findIndex((i) => i.design.id === designId);
    const removed = items[index];
    if (!removed) return;
    void hideItem({
      kind: 'design',
      id: designId,
      from: 'studio',
      screenId: 'ST-01',
      remove: () => {
        setItems((cur) => cur.filter((i) => i.design.id !== designId));
        return () =>
          setItems((cur) => {
            if (cur.some((i) => i.design.id === designId)) return cur;
            const next = [...cur];
            next.splice(Math.min(index, next.length), 0, removed);
            return next;
          });
      },
      onFailed: () => toast(MEMBER.couldNotHide),
    }).then((done) => {
      if (done) {
        toast(
          MEMBER.hidden,
          { label: MEMBER.undo, onPress: () => void done.undo() },
          HIDE_TOAST_MS,
        );
      }
    });
  };

  const header = (
    <View style={s.header}>
      <Text variant="body" tone="secondary" style={s.intro}>
        {STUDIO.intro}
      </Text>
      {/* ST-03 opens from here (D-TC-18); the text never goes in a route. */}
      <View style={s.intro}>
        <SearchField
          value=""
          onChangeText={() => undefined}
          label={STUDIO.search}
          placeholder={STUDIO.searchPlaceholder}
          disabled={offline}
          disabledReason={offline ? STUDIO.searchOffline : undefined}
          onPressLink={() => router.push('/studio/search')}
        />
      </View>
      <FilterChips
        variant="room"
        group={STUDIO.categories}
        chips={[
          { id: ALL, label: STUDIO.all },
          ...categories.map((c) => ({ id: c.slug, label: c.name })),
        ]}
        selected={[category ?? ALL]}
        onToggle={pickCategory}
      />
      <View style={s.filterRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={filterCount > 0 ? STUDIO.filtersCount(filterCount) : STUDIO.filters}
          onPress={openSheet}
          style={({ pressed }) => [s.filterButton, pressed && s.pressed]}
          testID="studio-filters"
        >
          <SlidersHorizontal
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textPrimary}
          />
          <Text variant="label">
            {filterCount > 0 ? STUDIO.filtersCount(filterCount) : STUDIO.filters}
          </Text>
        </Pressable>
        {filterCount > 0 ? (
          <Pressable accessibilityRole="button" onPress={clearFilters} hitSlop={space[12]}>
            <Text variant="label" tone="link">
              {STUDIO.clear}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <View style={s.intro}>
        <Switch
          label={STUDIO.realOnly}
          value={real.on}
          disabled={offline}
          disabledReason={offline ? STUDIO.realOnlyOffline : undefined}
          onChange={(next) => {
            restart();
            real.set(next, 'feed');
          }}
        />
        <Text variant="small" tone="secondary">
          {STUDIO.realOnlyHelp}
        </Text>
      </View>
      {cachedAt ? (
        <Text variant="caption" tone="tertiary" style={s.intro}>
          {STUDIO.lastUpdated(formatTime(cachedAt))}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={s.flex}>
      <MasonryGrid
        items={grid}
        status={status}
        listLabel={categoryName ? STUDIO.listFor(categoryName) : STUDIO.list}
        header={header}
        offline={offline}
        onEndReached={more}
        onRetry={items.length > 0 ? more : retryFirst}
        emptyVariant="empty"
        emptyReason="no_results"
        filtered={category !== null || filterCount > 0 || real.on}
        onEmptyAction={() => {
          clearFilters();
          setCategory(null);
          if (real.on) {
            restart();
            real.set(false, 'feed');
          }
        }}
      />
      <BottomSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title={STUDIO.filters}
        footer={<Button label={STUDIO.apply} onPress={applySheet} />}
      >
        <View style={s.sheet}>
          <Text variant="title3">{STUDIO.rooms}</Text>
          <FilterChips
            variant="room"
            wrap
            chips={ROOM_CHIPS}
            selected={draftRooms}
            onToggle={(id) => setDraftRooms((r) => toggle(r, id as RoomType))}
          />
          {styles.length > 0 ? (
            <>
              <Text variant="title3">{STUDIO.styles}</Text>
              <FilterChips
                variant="style"
                wrap
                maxSelected={2}
                chips={styles.map((st) => ({ id: st.slug, label: st.name }))}
                selected={draftStyles}
                onToggle={(id) => setDraftStyles((st) => toggle(st, id))}
              />
            </>
          ) : null}
        </View>
      </BottomSheet>
      {saver.sheet}
      <TileMenu
        visible={menuFor !== null}
        onClose={() => setMenuFor(null)}
        onNotForMe={() => {
          if (menuFor) notForMe(menuFor);
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  header: { gap: space[12], paddingBottom: space[16] },
  intro: { paddingHorizontal: size.gutter },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[16],
    paddingHorizontal: size.gutter,
  },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
    backgroundColor: color.surfaceRaised,
  },
  pressed: { backgroundColor: color.bgSubtle },
  sheet: { gap: space[12] },
});
