import type { StudioCategory, StudioDesign, StudioSearchResult } from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { track } from '@/lib/analytics';
import { NetworkError } from '@/lib/api';
import { searchRefusal } from '@/lib/ideas';
import { studioApi } from '@/lib/studio';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { FilterChips } from '../canvas/FilterChips';
import { MasonryGrid, type MasonryItem, type MasonryStatus } from '../canvas/MasonryGrid';
import { Tag } from '../Display';
import { FieldMessage } from '../FieldMessage';
import { IDEAS } from '../ideas/copy';
import { SearchField } from '../SearchField';
import { useOffline } from '../States';
import { Text } from '../Text';
import { STUDIO } from './copy';
import { designItem } from './DesignTile';

type Phase = 'idle' | 'searching' | 'results' | 'empty' | 'error';
interface Asked {
  q: string;
  category: string | null;
}

/**
 * ST-03 Studio search (TC-2, D-TC-13, D-TC-19), the C-03 pattern built from its parts: the search
 * field with Cancel, the Studio category chips, then the results with the count line, what the
 * search understood as chips, and the designs in the masonry grid with their own pages. The text
 * travels only in the POST body and is kept in this screen's state: never in a route, a log or an
 * event (the event carries counts). The Ideas refusals apply (two letters at least, no long
 * numbers). States: empty with a hint, typing, searching, results, no results with Clear, error
 * with Try again, and offline ("Connect to search.": search needs a connection).
 */
export function StudioSearchScreen() {
  const offline = useOffline();
  const [q, setQ] = useState('');
  const [tried, setTried] = useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [categories, setCategories] = useState<StudioCategory[]>([]);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [items, setItems] = useState<StudioDesign[]>([]);
  const [meta, setMeta] = useState<StudioSearchResult['meta'] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState<MasonryStatus>('end');
  const seq = useRef(0);

  useEffect(() => {
    void studioApi.categories().then(
      (c) => setCategories(c.data),
      () => setCategories([]),
    );
  }, []);

  const refusal = q.trim().length === 0 ? null : searchRefusal(q);
  const valid = q.trim().length > 0 && refusal === null;

  const run = useCallback(
    (ask: Asked) => {
      if (offline) return;
      const mine = ++seq.current;
      setAsked(ask);
      setPhase('searching');
      const filters = ask.category ? { category: ask.category } : undefined;
      studioApi.search(ask.q, filters).then(
        (r) => {
          if (mine !== seq.current) return;
          track(
            'studio_search_submitted',
            { chip_count: r.meta.interpreted.length, text_length: ask.q.trim().length },
            'ST-03',
          );
          setItems(r.data);
          setMeta(r.meta);
          setCursor(r.next_cursor);
          setMore(r.next_cursor ? 'loaded' : 'end');
          setPhase(r.data.length === 0 ? 'empty' : 'results');
        },
        (err: unknown) => {
          if (mine !== seq.current) return;
          // Offline is drawn by the field; anything else offers "Try again".
          setPhase(err instanceof NetworkError ? 'idle' : 'error');
        },
      );
    },
    [offline],
  );

  const submit = () => {
    setTried(true);
    if (valid) run({ q: q.trim(), category });
  };

  const pickCategory = (slug: string) => {
    const next = slug === category ? null : slug;
    setCategory(next);
    if (valid) run({ q: q.trim(), category: next });
  };

  const clear = () => {
    seq.current += 1;
    setQ('');
    setTried(false);
    setCategory(null);
    setAsked(null);
    setItems([]);
    setMeta(null);
    setCursor(null);
    setPhase('idle');
  };

  const next = () => {
    if (!asked || !cursor || more !== 'loaded') return;
    const mine = seq.current;
    setMore('loading');
    const filters = asked.category ? { category: asked.category } : undefined;
    studioApi.search(asked.q, filters, cursor).then(
      (r) => {
        if (mine !== seq.current) return;
        setItems((shown) => {
          const seen = new Set(shown.map((d) => d.id));
          return [...shown, ...r.data.filter((d) => !seen.has(d.id))];
        });
        setCursor(r.next_cursor);
        setMore(r.next_cursor ? 'loaded' : 'end');
      },
      () => {
        if (mine === seq.current) setMore('error');
      },
    );
  };

  const grid: MasonryItem[] = useMemo(
    () =>
      items.map((d) =>
        designItem(d, {
          onPress: () => {
            track('studio_design_opened', { design_id: d.id, from: 'search' }, 'ST-03');
            router.push(`/studio/${d.id}`);
          },
          saved: false,
        }),
      ),
    [items],
  );

  const message =
    !tried || !refusal
      ? undefined
      : refusal === 'too_short'
        ? IDEAS.tooShort
        : refusal === 'too_long'
          ? IDEAS.tooLong
          : undefined;

  const chips =
    categories.length > 0 ? (
      <FilterChips
        variant="room"
        wrap
        group={STUDIO.searchCategories}
        chips={categories.map((c) => ({ id: c.slug, label: c.name }))}
        selected={category ? [category] : []}
        disabled={offline}
        onToggle={pickCategory}
      />
    ) : null;

  const words = asked?.q ?? '';
  const count = meta && !meta.truncated ? meta.result_count : null;
  const resultsHeader = (
    <View style={s.resultsHead}>
      {chips}
      <Text variant="small" accessibilityRole="text" accessibilityLiveRegion="polite">
        {count === null ? STUDIO.resultsFor(words) : STUDIO.resultCount(count, words)}
      </Text>
      {meta && meta.interpreted.length > 0 ? (
        <View style={s.understood}>
          {meta.interpreted.map((c) => (
            <Tag key={`${c.kind}:${c.slug}`} label={c.label} />
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
      <View style={s.head}>
        <View style={s.field}>
          <SearchField
            value={q}
            onChangeText={(v) => {
              setQ(v);
              setTried(false);
            }}
            label={STUDIO.search}
            placeholder={STUDIO.searchPlaceholder}
            autoFocus
            maxLength={100}
            searching={phase === 'searching'}
            disabled={offline}
            disabledReason={offline ? STUDIO.searchOffline : undefined}
            caption={message}
            onSubmit={submit}
          />
          {refusal === 'digits' && !offline ? (
            <View style={s.error}>
              <FieldMessage message={IDEAS.refusedDigits} />
            </View>
          ) : null}
        </View>
        <Button
          label={STUDIO.cancel}
          variant="tertiary"
          fullWidth={false}
          onPress={() => router.back()}
        />
      </View>
      {phase === 'results' ? (
        <MasonryGrid
          items={grid}
          status={more}
          listLabel={STUDIO.resultsFor(words)}
          header={resultsHeader}
          onEndReached={next}
          onRetry={next}
          emptyVariant="empty"
          emptyReason="no_results"
        />
      ) : (
        <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
          {chips}
          {phase === 'idle' || phase === 'searching' ? (
            <Text variant="body" tone="secondary">
              {STUDIO.searchHint}
            </Text>
          ) : null}
          {phase === 'empty' ? (
            <View style={s.state}>
              <Text variant="title3" accessibilityLiveRegion="polite">
                {STUDIO.noResults(words)}
              </Text>
              <Text variant="body" tone="secondary">
                {STUDIO.noResultsBody}
              </Text>
              <View style={s.start}>
                <Button
                  label={STUDIO.clear}
                  variant="secondary"
                  fullWidth={false}
                  onPress={clear}
                />
              </View>
            </View>
          ) : null}
          {phase === 'error' ? (
            <View style={s.state}>
              <Text variant="title3" accessibilityLiveRegion="polite">
                {IDEAS.searchFailedTitle}
              </Text>
              <View style={s.start}>
                <Button
                  label={STUDIO.tryAgain}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => {
                    if (asked) run(asked);
                  }}
                />
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: size.gutter,
    paddingTop: space[8],
  },
  field: { flex: 1 },
  error: { marginTop: space[8] },
  body: {
    paddingHorizontal: size.gutter,
    paddingTop: space[16],
    paddingBottom: space[24],
    gap: space[20],
  },
  resultsHead: { gap: space[12], paddingHorizontal: size.gutter, paddingBottom: space[16] },
  understood: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  state: { gap: space[12] },
  start: { alignItems: 'flex-start' },
});
