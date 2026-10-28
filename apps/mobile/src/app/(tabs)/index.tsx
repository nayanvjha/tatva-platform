import type { CategoryRef, LocalityRef } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { SlidersHorizontal } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRootBar } from '@/components/AccountAvatar';
import { Button } from '@/components/Button';
import { AreaPill } from '@/components/discovery/AreaPill';
import { AreaSheet } from '@/components/discovery/AreaSheet';
import { DISCOVER } from '@/components/discovery/copy';
import { FilterSheet } from '@/components/discovery/FilterSheet';
import { OrderingSheet } from '@/components/discovery/OrderingSheet';
import {
  CardList,
  CardSkeletons,
  OrderingFooter,
  RelatedTrades,
} from '@/components/discovery/ResultParts';
import { TradeMarks } from '@/components/discovery/TradeMarks';
import { IconButton } from '@/components/IconButton';
import { Bone, Bones } from '@/components/pro/parts';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth';
import { formatTime } from '@/lib/dates';
import {
  discoveryApi,
  useListedTrades,
  useLocalities,
  useLiveCount,
  useResults,
  NO_FILTERS,
  type Filters,
} from '@/lib/discovery';
import { size, space } from '@/theme';

const SCREEN = 'H-30';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The homeowner's saved area (A-06, H-04), the starting point of the area pill. */
function useSavedArea(enabled: boolean) {
  const [saved, setSaved] = useState<{ area: LocalityRef | null } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    discoveryApi
      .homeArea()
      .then((area) => active && setSaved({ area }))
      .catch(() => active && setSaved({ area: null }));
    return () => {
      active = false;
    };
  }, [enabled]);
  return saved;
}

/**
 * H-30 Discover (DISCOVERY-001, 004, 009, 010; P8 phase 3.6). The search field is a link into
 * H-31; the area pill and the trade marks filter the verified list in the published order, 20 at
 * a time. Guests, homeowners and professionals see the same list (DISCOVERY-016). Space above the
 * search is left for the Amendment A Professionals and Shop segments, which are not built
 * (D-P8-30). Offline, the last list stays readable with its time (D-P8-37).
 */
export default function DiscoverScreen() {
  const { state } = useAuth();
  const homeowner = state.kind === 'signed_in' && state.me.active_role === 'homeowner';
  const offline = useOffline();
  const rootBar = useRootBar();
  const trades = useListedTrades();
  const localities = useLocalities();
  const saved = useSavedArea(homeowner);
  // 'saved' follows the homeowner's saved area until the person picks one here (it is not saved).
  const [picked, setPicked] = useState<{ area: LocalityRef | null } | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'area' | 'ordering' | 'filters' | null>(null);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [cleared, setCleared] = useState(false);

  // From Home (H-10): a trade circle opens this list with that trade; "See all of Gurugram" with
  // no area. Applied once per link (state adjusted during render).
  const params = useLocalSearchParams<{ category?: string; area?: string }>();
  const linkKey = `${params.category ?? ''}|${params.area ?? ''}`;
  const [linked, setLinked] = useState('|');
  if (linkKey !== linked) {
    setLinked(linkKey);
    if (params.category && UUID.test(params.category)) setCategoryId(params.category);
    if (params.area === 'all') setPicked({ area: null });
  }

  const waitingForSaved = homeowner && !picked && !saved;
  const area = picked ? picked.area : homeowner ? (saved?.area ?? null) : null;
  const filters: Filters = {
    categoryId,
    localityIds: area ? [area.id] : [],
    minYears: null,
  };
  const r = useResults(waitingForSaved ? null : { text: null, filters }, {
    screenId: SCREEN,
    cache: true,
  });
  const count = useLiveCount(sheet === 'filters', draft, null, offline);

  // A trade or area that no longer exists: filters reset and the wider list shows (H-30 frame).
  if (r.problem?.kind === 'invalid_filter' && (categoryId || area)) {
    if (r.problem.fields.includes('category')) setCategoryId(null);
    if (r.problem.fields.includes('locality')) setPicked({ area: null });
    setCleared(true);
  }

  const trade = trades.value?.find((t) => t.id === categoryId) ?? null;
  const ready = r.status === 'ready' && !r.searching;
  // category_opened once per trade, with the count of its list (13 §2.2).
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!categoryId || !ready || !r.meta || opened.current === categoryId) return;
    opened.current = categoryId;
    track(
      'category_opened',
      { category_id: categoryId, source_screen_id: SCREEN, result_count: r.meta.result_count },
      SCREEN,
    );
  }, [categoryId, ready, r.meta]);

  const limited = r.waitSeconds > 0;
  const locked = offline || limited;
  const pickTrade = (t: CategoryRef | null) => {
    setCleared(false);
    setCategoryId(t?.id ?? null);
    if (!t) opened.current = null;
  };
  const pickArea = (a: LocalityRef | null) => {
    setCleared(false);
    setPicked({ area: a });
  };
  const openSearch = () =>
    router.push({
      pathname: '/discover/results',
      params: {
        focus: '1',
        ...(categoryId ? { category: categoryId } : {}),
        ...(area ? { locality: area.id } : {}),
      },
    });

  // H-30 filter button: the H-31 sheet opens here on the page's trade and area; applying opens
  // H-31 with those filters already run, where each one is a removable chip (D-NG-01).
  const openFilters = () => {
    setDraft(filters);
    setSheet('filters');
  };
  const applyFilters = () => {
    setSheet(null);
    router.push({
      pathname: '/discover/results',
      params: {
        run: '1',
        ...(draft.categoryId ? { category: draft.categoryId } : {}),
        ...(draft.localityIds.length ? { locality: draft.localityIds.join(',') } : {}),
        ...(draft.minYears ? { years: String(draft.minYears) } : {}),
      },
    });
  };

  const items = r.items ?? [];
  const meta = r.meta;
  const ended = r.status === 'ready' && !r.nextCursor;

  let body: React.ReactNode;
  if (r.status === 'loading' || r.status === 'idle') {
    body = <CardSkeletons label={DISCOVER.loading} />;
  } else if (r.status === 'failed') {
    body = (
      <ErrorState
        variant="region"
        title={DISCOVER.loadFailed}
        message={DISCOVER.loadFailedBody}
        onRetry={offline ? undefined : r.retry}
      />
    );
  } else if (items.length === 0) {
    const related = meta?.suggestions?.related_categories ?? [];
    const all = meta?.suggestions?.all_gurugram ?? null;
    body = trade ? (
      <View style={styles.zero}>
        <Text variant="body">{DISCOVER.zeroTrade(trade.name, area?.name ?? null)}</Text>
        <RelatedTrades trades={related} onPick={pickTrade} />
        {area && all && all.count > 0 ? (
          <Button label={DISCOVER.searchAll(all.count)} onPress={() => pickArea(null)} />
        ) : null}
        <Button
          label={DISCOVER.clearFilters}
          variant="tertiary"
          onPress={() => {
            pickTrade(null);
            pickArea(null);
          }}
        />
      </View>
    ) : (
      <View style={styles.zero}>
        <Text variant="body">{DISCOVER.emptyArea(area?.name ?? 'Gurugram')}</Text>
        <Text variant="small" tone="secondary">
          {DISCOVER.emptyAreaBody}
        </Text>
        {area ? <Button label={DISCOVER.showAllGurugram} onPress={() => pickArea(null)} /> : null}
      </View>
    );
  } else {
    body = (
      <View style={styles.results}>
        {r.problem?.kind === 'failed' ? (
          <Banner
            tone="warning"
            title={DISCOVER.refreshFailed}
            message={DISCOVER.refreshFailedBody}
            action={
              <Button
                label={DISCOVER.retry}
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={r.retry}
              />
            }
          />
        ) : null}
        <CardList
          items={items}
          more={r.more}
          hasMore={!!r.nextCursor}
          onLoadMore={r.loadMore}
          disabled={locked}
          from={SCREEN}
        />
        {ended && area && items.length === 2 ? (
          <Text variant="small" tone="secondary">
            {DISCOVER.seenBoth(area.name)}
          </Text>
        ) : null}
        {ended && area && items.length < 20 ? (
          <Button
            label={DISCOVER.showAllGurugram}
            variant="secondary"
            fullWidth={false}
            onPress={() => pickArea(null)}
            disabled={locked}
          />
        ) : null}
        <OrderingFooter line={DISCOVER.verifiedOnly} onOrdering={() => setSheet('ordering')} />
      </View>
    );
  }

  return (
    <Screen
      title={DISCOVER.title}
      appBar={rootBar}
      refreshing={r.refreshing}
      onRefresh={offline ? undefined : r.refresh}
    >
      {/* D-P8-30: the Amendment A "Professionals | Shop" segment sits here, above the search. The
          sheet omits it while Shop is not launched in a build, so it waits for Shop (D-NG-02). */}
      <View style={styles.controls}>
        <View style={styles.searchRow}>
          <View style={styles.flex}>
            <SearchField
              value=""
              onChangeText={() => undefined}
              label={DISCOVER.search}
              placeholder={DISCOVER.search}
              onPressLink={openSearch}
              disabled={locked}
            />
          </View>
          <IconButton
            icon={SlidersHorizontal}
            label={DISCOVER.filters}
            disabled={locked}
            onPress={openFilters}
          />
        </View>
        <View style={styles.pill}>
          <AreaPill name={area?.name ?? null} onPress={() => setSheet('area')} disabled={locked} />
          {offline ? (
            <Text variant="caption" tone="tertiary">
              {DISCOVER.offline}
            </Text>
          ) : limited ? (
            <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
              {DISCOVER.waitCaption(r.waitSeconds)}
            </Text>
          ) : null}
        </View>
      </View>
      {limited ? <Banner tone="warning" title={DISCOVER.waitBanner(r.waitSeconds)} /> : null}
      {cleared ? <Banner tone="info" title={DISCOVER.invalid} /> : null}
      {trades.value ? (
        <TradeMarks
          trades={trades.value}
          selectedId={categoryId}
          onSelect={(id) => pickTrade(trades.value?.find((t) => t.id === id) ?? null)}
          disabled={locked}
        />
      ) : (
        <Bones label="Loading trades">
          <View style={styles.markBones}>
            {[0, 1, 2, 3].map((i) => (
              <Bone key={i} width={size.emptyIconCircle} height={size.emptyIconCircle} round />
            ))}
          </View>
        </Bones>
      )}
      <View style={styles.heading}>
        <Text variant="title3" accessibilityRole="header">
          {DISCOVER.heading(area?.name ?? null)}
        </Text>
        {(offline || r.fromCache) && r.loadedAt ? (
          <Text variant="caption" tone="tertiary">
            {DISCOVER.lastUpdated(formatTime(r.loadedAt))}
          </Text>
        ) : null}
      </View>
      {body}
      <AreaSheet
        visible={sheet === 'area'}
        onClose={() => setSheet(null)}
        areas={localities.value ?? []}
        selectedId={area?.id ?? null}
        onChoose={pickArea}
        state={localities.value ? 'ready' : localities.failed ? 'failed' : 'loading'}
        onRetry={localities.retry}
        noSavedArea={homeowner && saved !== null && saved.area === null}
      />
      <FilterSheet
        visible={sheet === 'filters'}
        onClose={() => setSheet(null)}
        trades={trades.value ?? []}
        areas={localities.value ?? []}
        draft={draft}
        onChange={setDraft}
        count={count}
        onApply={applyFilters}
      />
      <OrderingSheet
        visible={sheet === 'ordering'}
        onClose={() => setSheet(null)}
        text={meta?.ordering_explained ?? null}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  controls: { gap: space[12] },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1, minWidth: 0 },
  pill: { gap: space[4] },
  heading: { gap: space[4] },
  results: { gap: space[16] },
  zero: { gap: space[12], alignItems: 'stretch' },
  markBones: { flexDirection: 'row', justifyContent: 'space-between' },
});
