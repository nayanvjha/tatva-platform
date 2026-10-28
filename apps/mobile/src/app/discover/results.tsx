import { normaliseSearchText, type CategoryRef } from '@tatva/contracts';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { DISCOVER, RESULTS } from '@/components/discovery/copy';
import { FilterSheet } from '@/components/discovery/FilterSheet';
import { OrderingSheet } from '@/components/discovery/OrderingSheet';
import {
  CardList,
  CardSkeletons,
  OrderingFooter,
  RelatedTrades,
} from '@/components/discovery/ResultParts';
import { FilterChip, RemovableChip } from '@/components/Display';
import { Bone } from '@/components/pro/parts';
import { SearchField } from '@/components/SearchField';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { track } from '@/lib/analytics';
import { formatTime } from '@/lib/dates';
import {
  fieldState,
  filterGroups,
  NO_FILTERS,
  SEARCH_MAX,
  useListedTrades,
  useLiveCount,
  useLocalities,
  useResults,
  withoutInvalid,
  type Experience,
  type Filters,
} from '@/lib/discovery';
import { color, size, space } from '@/theme';

const SCREEN = 'H-31';
/** The trades offered under an empty, focused field (field state 2): the first six listed. */
const TRADE_SUGGESTIONS = 6;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Ids from H-30 (trade and area). The search text never travels in a route (MVP-D-077). */
function filtersFrom(params: { category?: string; locality?: string; years?: string }): Filters {
  const category = params.category && UUID.test(params.category) ? params.category : null;
  const localities = (params.locality ?? '')
    .split(',')
    .filter((id) => UUID.test(id))
    .slice(0, 5);
  const years = [3, 5, 10].find((n) => String(n) === params.years) as Experience | undefined;
  return { ...NO_FILTERS, categoryId: category, localityIds: localities, minYears: years ?? null };
}

/**
 * H-31 results and filters (DISCOVERY-002, 003, 008; P8 phase 3.6). Text search runs on the
 * search key through `POST /professionals/search`; there is no type-ahead. The text lives only in
 * this screen's state: never in the route, a chip, a heading or the offline cache. Filters apply
 * from the sheet with the live count; each applied filter is a removable chip.
 */
export default function ResultsScreen() {
  const params = useLocalSearchParams<{
    focus?: string;
    category?: string;
    locality?: string;
    years?: string;
    run?: string;
  }>();
  const offline = useOffline();
  const trades = useListedTrades();
  const localities = useLocalities();
  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(() => filtersFrom(params));
  // `run=1`: the H-30 filter sheet already chose, so the list runs at once (D-NG-01).
  const [ran, setRan] = useState(params.run === '1');
  const [sheet, setSheet] = useState<'filters' | 'ordering' | null>(null);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [cleared, setCleared] = useState(false);
  const r = useResults(ran ? { text: submitted, filters } : null, { screenId: SCREEN });
  const count = useLiveCount(sheet === 'filters', draft, submitted, offline);
  const field = fieldState(text);

  if (r.problem?.kind === 'invalid_filter') {
    const next = withoutInvalid(filters, r.problem.fields);
    if (
      next.categoryId !== filters.categoryId ||
      next.localityIds.length !== filters.localityIds.length
    ) {
      setFilters(next);
      setCleared(true);
    }
  }

  // filter_applied after the sheet applies, with the count of the list it produced (13 §2.2).
  const pendingEvent = useRef<Filters | null>(null);
  const settled = r.status === 'ready' && !r.searching && r.meta !== null;
  useEffect(() => {
    const f = pendingEvent.current;
    if (!f || !settled || !r.meta) return;
    pendingEvent.current = null;
    track(
      'filter_applied',
      {
        filter_keys: [
          ...(f.categoryId ? ['category'] : []),
          ...(f.localityIds.length ? ['locality'] : []),
          ...(f.minYears ? ['years_min'] : []),
        ],
        category_id: f.categoryId,
        locality_id: f.localityIds[0] ?? null,
        years_min: f.minYears,
        result_count: r.meta.result_count,
      },
      SCREEN,
    );
  }, [settled, r.meta]);

  const limited = r.waitSeconds > 0;
  const locked = offline || limited;
  const run = (next: Filters, withText: string | null) => {
    setCleared(false);
    setFilters(next);
    setSubmitted(withText);
    setRan(true);
  };
  const currentText = () => (field.sendable ? normaliseSearchText(text) : null);
  const submit = () => {
    if (!field.sendable || locked) return;
    run(filters, normaliseSearchText(text));
  };
  const pickTrade = (t: CategoryRef) => {
    setText('');
    run({ ...filters, categoryId: t.id }, null);
  };
  const changeFilters = (next: Filters) => (ran ? run(next, submitted) : setFilters(next));

  const tradeName = (id: string) => trades.value?.find((t) => t.id === id)?.name ?? null;
  const areaName = (id: string) => localities.value?.find((l) => l.id === id)?.name ?? null;
  const chips: { key: string; label: string; remove: () => void }[] = [];
  if (filters.categoryId && tradeName(filters.categoryId))
    chips.push({
      key: 'trade',
      label: tradeName(filters.categoryId)!,
      remove: () => changeFilters({ ...filters, categoryId: null }),
    });
  for (const id of filters.localityIds) {
    const name = areaName(id);
    if (name)
      chips.push({
        key: id,
        label: name,
        remove: () =>
          changeFilters({ ...filters, localityIds: filters.localityIds.filter((x) => x !== id) }),
      });
  }
  if (filters.minYears)
    chips.push({
      key: 'years',
      label: RESULTS.years(filters.minYears),
      remove: () => changeFilters({ ...filters, minYears: null }),
    });

  const caption =
    field.note === 'short'
      ? RESULTS.short
      : field.note === 'too_long'
        ? RESULTS.tooLong
        : field.note === 'digits'
          ? RESULTS.digits
          : undefined;
  const items = r.items ?? [];
  const meta = r.meta;
  const total = meta?.result_count ?? items.length;

  let body: React.ReactNode = null;
  if (!ran) {
    body =
      text.length === 0 && trades.value && trades.value.length > 0 ? (
        <View style={styles.suggest}>
          <Text variant="eyebrow" tone="tertiary">
            {RESULTS.byTrade}
          </Text>
          <View style={styles.chips}>
            {trades.value.slice(0, TRADE_SUGGESTIONS).map((t) => (
              <FilterChip key={t.id} label={t.name} selected={false} onPress={() => pickTrade(t)} />
            ))}
          </View>
        </View>
      ) : null;
  } else if (r.status === 'loading') {
    body = <CardSkeletons label={RESULTS.loading} />;
  } else if (r.status === 'failed') {
    body = (
      <ErrorState
        variant="region"
        title={RESULTS.failed}
        message={RESULTS.failedBody}
        onRetry={locked ? undefined : r.retry}
      />
    );
  } else if (items.length === 0) {
    const related = meta?.suggestions?.related_categories ?? [];
    const all = meta?.suggestions?.all_gurugram ?? null;
    body =
      submitted && filterGroups(filters) === 0 ? (
        <View style={styles.zero}>
          <Text variant="body">{RESULTS.noText(submitted)}</Text>
          <Text variant="small" tone="secondary">
            {RESULTS.noTextHelp}
          </Text>
          <RelatedTrades trades={related} onPick={pickTrade} label="" />
        </View>
      ) : (
        <View style={styles.zero}>
          <Text variant="body">{RESULTS.noFilters}</Text>
          <RelatedTrades trades={related} onPick={pickTrade} />
          {filters.localityIds.length > 0 && all && all.count > 0 ? (
            <Button
              label={DISCOVER.searchAll(all.count)}
              onPress={() => run({ ...filters, localityIds: [] }, submitted)}
            />
          ) : null}
          <Button
            label={RESULTS.clearAllFilters}
            variant="tertiary"
            onPress={() => run(NO_FILTERS, submitted)}
          />
        </View>
      );
  } else {
    body = (
      <View style={styles.results}>
        {r.problem?.kind === 'failed' ? (
          <Banner
            tone="warning"
            title={RESULTS.keptFailed}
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
        {!r.nextCursor ? (
          <OrderingFooter
            line={total === 1 ? RESULTS.seenOne : RESULTS.seenAll(total)}
            onOrdering={() => setSheet('ordering')}
          />
        ) : null}
      </View>
    );
  }

  const showCount = ran && r.status === 'ready' && items.length > 0;
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" />
      <View style={styles.header}>
        <SearchField
          value={text}
          onChangeText={setText}
          label={RESULTS.label}
          placeholder={RESULTS.placeholder}
          searching={r.searching && ran}
          onSubmit={submit}
          autoFocus={params.focus === '1'}
          maxLength={SEARCH_MAX}
          caption={caption}
          disabled={locked}
          disabledReason={offline ? DISCOVER.offline : undefined}
          onFilters={() => {
            setDraft(filters);
            setSheet('filters');
          }}
          filterCount={filterGroups(filters)}
        />
        {r.searching && ran && items.length > 0 ? (
          <Bone width="45%" height={space[16]} />
        ) : showCount ? (
          <Text variant="label" accessibilityLiveRegion="polite" numberOfLines={1}>
            {RESULTS.count(total)}
          </Text>
        ) : null}
        {chips.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            {chips.map((c) => (
              <RemovableChip
                key={c.key}
                label={c.label}
                onRemove={locked ? () => undefined : c.remove}
              />
            ))}
            <Button
              label={RESULTS.clearAll}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              disabled={locked}
              onPress={() => changeFilters(NO_FILTERS)}
            />
          </ScrollView>
        ) : null}
      </View>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.column}>
          {limited ? <Banner tone="warning" title={DISCOVER.waitBanner(r.waitSeconds)} /> : null}
          {cleared ? <Banner tone="info" title={DISCOVER.invalid} /> : null}
          {offline && r.loadedAt ? (
            <Text variant="caption" tone="tertiary">
              {DISCOVER.lastUpdated(formatTime(r.loadedAt))}
            </Text>
          ) : null}
          {body}
        </View>
      </ScrollView>
      <FilterSheet
        visible={sheet === 'filters'}
        onClose={() => setSheet(null)}
        trades={trades.value ?? []}
        areas={localities.value ?? []}
        draft={draft}
        onChange={setDraft}
        count={count}
        onApply={() => {
          pendingEvent.current = draft;
          setSheet(null);
          run(draft, currentText());
        }}
      />
      <OrderingSheet
        visible={sheet === 'ordering'}
        onClose={() => setSheet(null)}
        text={meta?.ordering_explained ?? null}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  header: {
    gap: space[8],
    paddingHorizontal: size.gutter,
    paddingBottom: space[12],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
  },
  chipRow: { gap: space[8], alignItems: 'center' },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[16], paddingBottom: space[48] },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center', gap: space[16] },
  suggest: { gap: space[12] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  results: { gap: space[16] },
  zero: { gap: space[12] },
});
