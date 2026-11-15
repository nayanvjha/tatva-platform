import {
  normaliseSearchText,
  type Idea,
  type IdeaList,
  type IdeasSearchFilters,
  type RoomType,
  type StudioCategory,
  type StudioDesign,
  type Style,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
} from 'react-native';
import { SlidersHorizontal, X } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { IconButton } from '@/components/IconButton';
import { SearchField } from '@/components/SearchField';
import { Banner, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { STUDIO } from '@/components/studio/copy';
import { designItem } from '@/components/studio/DesignTile';
import { StudioEntry } from '@/components/studio/StudioEntry';
import { CanvasHero } from '@/components/canvas/CanvasHero';
import { FilterChips } from '@/components/canvas/FilterChips';
import { IdeaTile } from '@/components/canvas/IdeaTile';
import { MEMBER } from '@/components/community/copy';
import { TileMenu } from '@/components/community/TileMenu';
import { useToast } from '@/components/Overlays';
import { BandFilters, bandCount, type Bands } from './BandFilters';
import { InspirationRails } from './InspirationRails';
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
import {
  HIDE_TOAST_MS,
  hideItem,
  interestLabels,
  useCanHide,
  useInterests,
  type HideKind,
} from '@/lib/member-controls';
import { ApiError, NetworkError } from '@/lib/api';
import { canvasApi, loadCanvasFirstPage, splitCanvasPage } from '@/lib/canvas-feed';
import { studioApi, useStudioStatus } from '@/lib/studio';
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
  type AppliedChip,
  type IdeaQuery,
  type IdeasSearchState,
} from '@/lib/ideas';
import { color, radius, size, space } from '@/theme';
import { IDEAS } from './copy';
import { FilterSheet } from './FilterSheet';
import { OrderLine } from './OrderLine';
import { shortName } from './shortName';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];
const ALL = 'all';
/** Scroll distance that counts as a direction change for the sticky chip row. */
const SCROLL_SLOP = 4;

/**
 * The rooms as the end-of-feed button names them ("Browse professionals for bedrooms", C-01 Chip
 * selected, Bedroom). Written out, because a plain plural reads badly ("dinings"). "Other" keeps the
 * plain "Browse professionals".
 */
const ROOM_PLURAL: Readonly<Record<Exclude<RoomType, 'other'>, string>> = {
  living: 'living rooms',
  bedroom: 'bedrooms',
  master_bedroom: 'master bedrooms',
  kids_bedroom: "kids' bedrooms",
  kitchen: 'kitchens',
  dining: 'dining rooms',
  bathroom: 'bathrooms',
  balcony: 'balconies',
  study: 'studies',
  pooja: 'pooja rooms',
  foyer: 'foyers',
  utility: 'utility rooms',
};

export function browseLabelFor(room: RoomType): string | undefined {
  return room === 'other' ? undefined : IDEAS.browseFor(ROOM_PLURAL[room]);
}

/** The group of an applied chip ("chip:room:kitchen" and "filter:room:kitchen" are both room). */
const kindOf = (c: AppliedChip) => c.id.split(':')[1] ?? '';

/**
 * The results line (C-03 Results frames, A2 T-E02) from the server's count. Without a count (more
 * than a page from the feed, a truncated count, or none yet) or with none found, the wording stays
 * without a number. Text left over reads "Showing 4 ideas for oak"; a search that is only one room
 * (and styles) reads "Showing 3 Living room ideas"; anything else "Showing 2 ideas".
 */
export function summaryLine(
  search: IdeasSearchState,
  applied: readonly AppliedChip[],
  count: number | null,
): string {
  const text = !isFilterOnly(search);
  if (count === null || count === 0) {
    return text ? IDEAS.showingFor(search.q) : IDEAS.showingWith(applied.length);
  }
  if (text && normaliseSearchText(search.residual).length > 0) {
    return IDEAS.showingForCount(count, search.q);
  }
  const rooms = new Set<RoomType>([
    ...search.chips.filter((c) => c.kind === 'room').map((c) => c.slug as RoomType),
    ...(search.filters.room ?? []),
  ]);
  const onlyRoomAndStyle = applied.every((c) => kindOf(c) === 'room' || kindOf(c) === 'style');
  const [only] = [...rooms];
  if (rooms.size === 1 && onlyRoomAndStyle && only) {
    const chip = search.chips.find((c) => c.kind === 'room' && c.slug === only);
    return IDEAS.showingRoomCount(count, chip?.label ?? ROOM_LABEL[only] ?? only);
  }
  return IDEAS.showingCount(count);
}

export { shortName } from './shortName';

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
  const role = auth.kind === 'signed_in' ? auth.me.active_role : null;
  const prefs = usePreferences(role);
  // TC-6a (D-TC-94): with the community on, the chosen interests (ST-05) narrow the feed instead
  // (`prefs=2`, every axis); "Show everything" turns both off for the session.
  const interests = useInterests(role);
  const interestsOn = interests.active && !prefs.showEverything;
  const canHide = useCanHide(auth.kind === 'signed_in');
  const toast = useToast();
  const [menuFor, setMenuFor] = useState<{ kind: HideKind; id: string; photoId: string } | null>(
    null,
  );
  const [prefStyles, setPrefStyles] = useState<Style[] | null>(null);
  const [prefStylesFailed, setPrefStylesFailed] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [room, setRoom] = useState<RoomType | null>(null);
  const [styleSlugs, setStyleSlugs] = useState<string[]>([]);
  // EC-007: home type, budget and room size filters (only tagged projects match).
  const [bands, setBands] = useState<Bands>({});
  const [styles, setStyles] = useState<Style[]>([]);
  const [items, setItems] = useState<Idea[]>([]);
  /**
   * The one Canvas feed (TC-2, D-TC-09): while the Studio is on, a published design stands in
   * place of its photo. Kept by photo id, so the photo list and its de-duplication are unchanged.
   */
  const studio = useStudioStatus();
  const studioOn = studio.enabled;
  const [designs, setDesigns] = useState<ReadonlyMap<string, StudioDesign>>(new Map());
  const [studioCategories, setStudioCategories] = useState<StudioCategory[]>([]);
  const [studioCategory, setStudioCategory] = useState<string | null>(null);
  const [meta, setMeta] = useState<IdeaList['meta']>({
    thin_supply: false,
    styles_active: false,
    scope: null,
    widened: false,
  });
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<MasonryStatus>('loading');
  const [offline, setOffline] = useState(false);
  /** The exact number of ideas this search or filter has, when the server gave one (T-E02). */
  const [resultCount, setResultCount] = useState<number | null>(null);
  /** A 429 on the search: the warning banner in place of the grid (C-03 Rate limited). */
  const [rateLimited, setRateLimited] = useState(false);
  /** A 400 on the filters: they were cleared and the banner says so (C-03 Invalid filters). */
  const [invalidCleared, setInvalidCleared] = useState(false);
  /** True while this screen clears invalid filters itself, so its own change keeps the banner. */
  const clearingInvalid = useRef(false);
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
        if (!clearingInvalid.current) setInvalidCleared(false);
        setRateLimited(false);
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
  // The feed (not a text search) comes from GET /canvas/feed while the Studio is on (D-TC-09).
  const oneFeed = studioOn && !textSearch;

  useEffect(() => {
    if (!studioOn) return;
    void studioApi.categories().then(
      (c) => setStudioCategories(c.data),
      () => setStudioCategories([]),
    );
  }, [studioOn]);
  const query: IdeaQuery = useMemo(
    () =>
      search && isFilterOnly(search)
        ? feedQueryFor(search.filters)
        : {
            rooms: room ? [room] : [],
            styles: styleSlugs,
            prefs: prefs.active && !interestsOn,
            interests: interestsOn,
            ...bands,
          },
    [search, room, styleSlugs, prefs.active, interestsOn, bands],
  );

  useEffect(() => {
    if ((!prefs.enabled && !interests.enabled) || prefStyles !== null) return;
    void ideasApi.styles().then(
      (s) => setPrefStyles(s.data),
      () => setPrefStylesFailed(true),
    );
  }, [prefs.enabled, interests.enabled, prefStyles]);

  /** A filter change or a retry starts again from the skeleton (set in the event, not the effect). */
  const restart = useCallback((keepNotice = false) => {
    if (!keepNotice) setInvalidCleared(false);
    setRateLimited(false);
    setStatus('loading');
    setItems([]);
    setStuck(false);
    setReloadKey((k) => k + 1);
  }, []);

  /**
   * C-03 Invalid filters cleared (T-E07): the server refused the filters (a stale deep link or a
   * deactivated style). They are cleared, the feed reloads without them, and the banner says so.
   * A text search keeps its words and what was understood from them.
   */
  const clearInvalid = useCallback(() => {
    setInvalidCleared(true);
    clearingInvalid.current = true;
    try {
      restart(true);
      setRoom(null);
      setStyleSlugs([]);
      const now = ideasSearchSession.get();
      if (now) {
        ideasSearchSession.set(isFilterOnly(now) ? null : { ...now, filters: {}, labels: {} });
      }
    } finally {
      clearingInvalid.current = false;
    }
  }, [restart]);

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
      // A search (MB-5): pages come from POST /ideas/search with the cursor in the body. The first
      // page C-03 already fetched for this search is used once (T-E12: one POST per submit).
      const pre = ideasSearchSession.takeFirst(textSearch);
      return (pre ? Promise.resolve(pre) : ideasApi.search(textSearch.q, textSearch.filters))
        .then(
          (r) => {
            if (!current()) return;
            setItems(r.data);
            setDesigns(new Map());
            setMeta({
              thin_supply: false,
              styles_active: r.meta.styles_active,
              scope: null,
              widened: false,
            });
            setCursor(r.next_cursor);
            setResultCount(r.meta.truncated ? null : r.meta.result_count);
            setOffline(false);
            setStatus(r.data.length === 0 ? 'empty' : r.next_cursor ? 'loaded' : 'end');
          },
          (err: unknown) => {
            if (!current()) return;
            if (invalidFilters(err) && filterCount(textSearch.filters) > 0) {
              clearInvalid();
              return;
            }
            setOffline(err instanceof NetworkError);
            setRateLimited(err instanceof ApiError && err.code === 'RATE_LIMITED');
            setStatus('error');
          },
        )
        .finally(done);
    }
    const firstPage = oneFeed
      ? loadCanvasFirstPage(query, search ? null : studioCategory).then((first) => {
          const split = splitCanvasPage(first.value);
          return {
            ...first,
            value: {
              data: split.ideas,
              next_cursor: first.value.next_cursor,
              meta: first.value.meta,
            },
            designs: split.designs,
          };
        })
      : loadFirstPage(query).then((first) => ({
          ...first,
          designs: new Map<string, StudioDesign>(),
        }));
    return firstPage
      .then(
        (first) => {
          if (!current()) return;
          setItems(first.value.data);
          setDesigns(first.designs);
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
          // A whole result on one page is an exact count; the feed gives no other.
          setResultCount(
            first.fromCache || first.value.next_cursor ? null : first.value.data.length,
          );
          setOffline(first.fromCache);
          setCachedAt(first.fromCache ? first.loadedAt : null);
          setStatus(
            first.value.data.length === 0 ? 'empty' : first.value.next_cursor ? 'loaded' : 'end',
          );
        },
        (err: unknown) => {
          if (!current()) return;
          if (invalidFilters(err) && hasUserFilters(query)) {
            clearInvalid();
            return;
          }
          setOffline(err instanceof NetworkError);
          setRateLimited(err instanceof ApiError && err.code === 'RATE_LIMITED');
          setStatus('error');
        },
      )
      .finally(done);
  }, [query, textSearch, clearInvalid, oneFeed, studioCategory, search]);

  // The first page waits for the Studio switch, so a launch reads one feed, not both (TC2.5).
  useEffect(() => {
    if (!studio.settled) return;
    void load();
  }, [load, reloadKey, studio.settled]);

  useEffect(() => {
    if (!meta.styles_active) return;
    void ideasApi
      .styles()
      .then((s) => setStyles(s.data))
      .catch(() => setStyles([]));
  }, [meta.styles_active]);

  /**
   * The next page. While it is on its way the grid says "Loading more ideas" after a second; a
   * failure keeps the tiles and shows "Couldn't load more ideas." with "Try again", which asks for
   * this page again (`force`), never the whole feed (T-C01). Offline keeps its own row.
   */
  const more = async (force = false) => {
    if (loading.current || !cursor || (!force && status !== 'loaded')) return;
    loading.current = true;
    const mine = seq.current;
    setStatus('loading');
    try {
      const page = textSearch
        ? await ideasApi.search(textSearch.q, textSearch.filters, cursor)
        : oneFeed
          ? await canvasApi.list(query, search ? null : studioCategory, cursor).then((p) => {
              const split = splitCanvasPage(p);
              return { data: split.ideas, next_cursor: p.next_cursor, designs: split.designs };
            })
          : await ideasApi.list(query, cursor);
      // A restart while this page was on its way: the page belongs to the old feed.
      if (mine !== seq.current) return;
      if ('designs' in page && page.designs.size > 0) {
        setDesigns((shown) => new Map([...shown, ...page.designs]));
      }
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
      if (mine !== seq.current) return;
      if (err instanceof NetworkError) {
        setOffline(true);
        setStatus('loaded');
      } else {
        setStatus('error');
      }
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
        const d = designs.get(idea.id);
        if (d) {
          return designItem(d, {
            onMore: canHide
              ? () => setMenuFor({ kind: 'design', id: d.id, photoId: idea.id })
              : undefined,
            onPress: () => {
              track('studio_design_opened', { design_id: d.id, from: 'canvas' }, 'C-01');
              router.push(`/studio/${d.id}`);
            },
            onSave: flags.boards
              ? () =>
                  saveOpen({
                    portfolioImageId: idea.id,
                    roomType: idea.room_type,
                    imageUrl: tileUri(idea.image),
                    title: d.title,
                  })
              : undefined,
            saved: saved.has(idea.id),
          });
        }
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
              onMore={
                canHide
                  ? () => setMenuFor({ kind: 'idea', id: idea.id, photoId: idea.id })
                  : undefined
              }
            />
          ),
        };
      }),
    [items, designs, flags.boards, fromSearch, saveOpen, saved, canHide],
  );

  const off = connOffline || offline;
  const showStyles = !search && meta.styles_active && !meta.thin_supply && styles.length > 0;
  const applied = search ? appliedChips(search) : [];
  // "Filters, 6 selected" counts the groups with a choice, as the Many applied chips frame does
  // (nine chips in six groups), not each chip.
  const badge = search
    ? new Set(applied.map(kindOf)).size
    : (room ? 1 : 0) + (styleSlugs.length > 0 ? 1 : 0);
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
  const notice = invalidCleared ? (
    <View style={styles_.padded}>
      <Banner tone="info" title={IDEAS.filtersCleared} />
    </View>
  ) : null;
  // The line counts only once this search's answer is in (the Searching frame has no number).
  const shownCount = status === 'loading' && items.length === 0 ? null : resultCount;
  const summary = search ? (
    <View style={styles_.summary}>
      <Text variant="small" accessibilityRole="text" accessibilityLiveRegion="polite">
        {summaryLine(search, applied, shownCount)}
      </Text>
      {/* A text match with nothing understood draws no chip row (C-03 Results, text match). */}
      {applied.length > 0 ? (
        <View style={styles_.applied}>
          {applied.map((c) => (
            <AppliedChipView
              key={c.id}
              label={c.label}
              onRemove={() => ideasSearchSession.set(removeApplied(search, c.id))}
            />
          ))}
          <Button
            label={IDEAS.clearAll}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => ideasSearchSession.set(null)}
          />
        </View>
      ) : null}
    </View>
  ) : null;
  /**
   * "Not for me" (D-TC-93): the tile leaves the grid at once; "Hidden. Undo" for 6 seconds puts it
   * back where it was. A failure puts it back and says so. Hiding the last tile on screen asks for
   * the next page once, so the grid never sits empty while more exists.
   */
  const notForMe = (target: { kind: HideKind; id: string; photoId: string }) => {
    const index = items.findIndex((i) => i.id === target.photoId);
    const removed = items[index];
    if (!removed) return;
    const last = items.length === 1;
    void hideItem({
      kind: target.kind,
      id: target.id,
      from: fromSearch ? 'search' : 'canvas',
      screenId: 'C-01',
      remove: () => {
        setItems((cur) => cur.filter((i) => i.id !== target.photoId));
        if (last && cursor) void more(true);
        else if (last) setStatus('empty');
        return () => {
          setItems((cur) => {
            if (cur.some((i) => i.id === removed.id)) return cur;
            const next = [...cur];
            next.splice(Math.min(index, next.length), 0, removed);
            return next;
          });
          setStatus((st) => (st === 'empty' ? 'end' : st));
        };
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
  const prefLabels = [
    ...prefs.prefs.room_types.map((r) => ROOM_LABEL[r]),
    ...prefs.prefs.style_ids
      .map((id) => prefStyles?.find((s) => s.id === id)?.name)
      .filter((n): n is string => !!n),
  ];
  const scopeLabels =
    interests.active && interests.value
      ? interestLabels(
          interests.value,
          (r) => ROOM_LABEL[r],
          (id) => prefStyles?.find((s) => s.id === id)?.name,
        )
      : prefLabels;
  const scopeLine =
    ((prefs.enabled && hasPrefs(prefs.prefs)) || interests.active) && !search ? (
      <View style={styles_.padded}>
        <FeedScopeLine
          labels={scopeLabels}
          onEdit={interests.enabled ? () => router.push('/account/interests') : undefined}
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
      {/* The Design Studio entry rides under the hero on the Canvas tab only (28-DESIGN-STUDIO). */}
      {hero ? <StudioEntry /> : null}
      {/* EC-007 (EC-I-01): Recently viewed and Trending, on the plain feed only. */}
      {hero && !search && room === null && styleSlugs.length === 0 && bandCount(bands) === 0 ? (
        <InspirationRails signedIn={auth.kind === 'signed_in'} offline={off} />
      ) : null}
      <View
        testID="ideas-stick-anchor"
        onLayout={(e: LayoutChangeEvent) => {
          stickAt.current = e.nativeEvent.layout.y;
        }}
      >
        {pinned}
      </View>
      {notice}
      {summary}
      {scopeLine}
      {roomChips}
      {!search ? (
        <BandFilters
          value={bands}
          disabled={off}
          onChange={(next) => {
            restart();
            setBands(next);
          }}
        />
      ) : null}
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
      {oneFeed && !search && studioCategories.length > 0 ? (
        <FilterChips
          variant="room"
          group={STUDIO.canvasGroup}
          chips={studioCategories.map((c) => ({ id: c.slug, label: c.name }))}
          selected={studioCategory ? [studioCategory] : []}
          disabled={off}
          onToggle={(slug) => {
            restart();
            setStudioCategory((cur) => (cur === slug ? null : slug));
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

  const filtered =
    search !== null ||
    room !== null ||
    styleSlugs.length > 0 ||
    bandCount(bands) > 0 ||
    (oneFeed && studioCategory !== null);
  const emptyVariant = meta.thin_supply && !filtered ? 'thin_supply' : 'empty';
  const clearAll = () => {
    restart();
    setRoom(null);
    setStyleSlugs([]);
    setBands({});
    setStudioCategory(null);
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
        onRetry={items.length > 0 ? () => void more(true) : () => restart()}
        emptyVariant={emptyVariant}
        emptyReason="no_results"
        endRoom={room ? ROOM_LABEL[room] : undefined}
        browseLabel={room ? browseLabelFor(room) : undefined}
        filtered={filtered}
        emptyQuery={textSearch?.q}
        errorState={
          rateLimited ? (
            <View style={styles_.state}>
              <Banner tone="warning" title={IDEAS.rateLimited} />
            </View>
          ) : undefined
        }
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
          knownCount={prefs.active && !search ? null : resultCount}
          onClose={() => setFiltersOpen(false)}
          onApply={applyFilters}
        />
      ) : null}
      {saver.sheet}
      <TileMenu
        visible={menuFor !== null}
        onClose={() => setMenuFor(null)}
        disabled={off}
        onNotForMe={() => {
          if (menuFor) notForMe(menuFor);
        }}
      />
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

/** True for the server's 400 on the request's shape: here only the filters can be at fault. */
function invalidFilters(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'VALIDATION_FAILED';
}

/** A feed query that carries a room, style, trade, area or pairs filter (preferences do not count). */
function hasUserFilters(q: IdeaQuery): boolean {
  return (
    (q.rooms?.length ?? 0) > 0 ||
    (q.styles?.length ?? 0) > 0 ||
    !!q.category ||
    (q.localities?.length ?? 0) > 0 ||
    !!q.pairsOnly
  );
}

/** An applied chip under the results line; its remove control is named "Remove Room: Kitchen". */
function AppliedChipView({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <View style={styles_.chip}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={IDEAS.removeChip(label)}
        onPress={onRemove}
        hitSlop={space[12]}
      >
        <X
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
      </Pressable>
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
  state: { paddingHorizontal: size.gutter, paddingVertical: space[20] },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    minHeight: size.chip,
    minWidth: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
});
