import type { Category, IdeasSearchFilters, Locality, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NetworkError } from '@/lib/api';
import { discoveryApi } from '@/lib/discovery';
import { ideasApi, ideasSearchSession, searchRefusal } from '@/lib/ideas';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { FilterChips } from '../canvas/FilterChips';
import { SearchField } from '../SearchField';
import { useOffline } from '../States';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { track, useScreenViewed } from '@/lib/analytics';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];
const DEBOUNCE_MS = 300;

type Preview =
  | { kind: 'idle' }
  | { kind: 'counting' }
  | { kind: 'ready'; count: number; chips: { label: string; key: string }[]; residual: string }
  | { kind: 'error' };

/**
 * C-03 Ideas search and filters (MB-5, prompt 06 section 9; prompt 60 section 60.3). The text and
 * filters are sent in a POST body only; the interpreted chips and the count update 300 ms after the
 * last change. "Show {n} ideas" stores the search for the session and returns to C-01, which shows
 * the results. Style group only while a style is active; areas up to 5; colour and material absent
 * (A2.2 row 5). Offline: text search is disabled with a line.
 */
export function SearchScreen() {
  useScreenViewed('C-03');
  const start = ideasSearchSession.get();
  const offline = useOffline();
  const [q, setQ] = useState(start?.q ?? '');
  const [filters, setFilters] = useState<IdeasSearchFilters>(start?.filters ?? {});
  const [preview, setPreview] = useState<Preview>({ kind: 'idle' });
  const [styles, setStyles] = useState<Style[]>([]);
  const [trades, setTrades] = useState<Category[]>([]);
  const [areas, setAreas] = useState<Locality[]>([]);
  const seq = useRef(0);

  useEffect(() => {
    ideasApi.styles().then(
      (r) => setStyles(r.data),
      () => setStyles([]),
    );
    discoveryApi.trades().then(setTrades, () => setTrades([]));
    discoveryApi.localities().then(setAreas, () => setAreas([]));
  }, []);

  const refusal = q.trim().length === 0 ? null : searchRefusal(q);
  const valid = q.trim().length > 0 && refusal === null;

  useEffect(() => {
    if (!valid || offline) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      setPreview({ kind: 'counting' });
      ideasApi.search(q, filters, null, 1).then(
        (r) => {
          if (mine !== seq.current) return;
          setPreview({
            kind: 'ready',
            count: r.meta.result_count,
            chips: r.meta.interpreted.map((c) => ({ label: c.label, key: `${c.kind}:${c.slug}` })),
            residual: r.meta.residual,
          });
        },
        (err: unknown) => {
          if (mine !== seq.current) return;
          setPreview(err instanceof NetworkError ? { kind: 'idle' } : { kind: 'error' });
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q, filters, valid, offline]);

  const toggle = <K extends 'room' | 'style' | 'locality'>(key: K, id: string, max: number) =>
    setFilters((f) => {
      const cur: string[] = f[key] ?? [];
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(0, max);
      return { ...f, [key]: next };
    });

  const apply = () => {
    if (shown.kind !== 'ready' || shown.count === 0) return;
    void ideasApi.search(q, filters, null, 1).then((r) => {
      // MB-7 (21/12 M-02): counts only, never the text.
      track(
        'ideas_search_submitted',
        { chip_count: r.meta.interpreted.length, text_length: q.trim().length },
        'C-03',
      );
      ideasSearchSession.set({ q, filters, chips: r.meta.interpreted, residual: r.meta.residual });
      router.back();
    });
  };

  // Invalid or offline text shows no count (derived, not stored).
  const shown: Preview = valid && !offline ? preview : { kind: 'idle' };

  const footer = useMemo(() => {
    if (preview.kind === 'counting') return { label: IDEAS.counting, disabled: true };
    if (preview.kind === 'ready' && preview.count === 0)
      return { label: IDEAS.noneMatch, disabled: true };
    if (preview.kind === 'ready') return { label: IDEAS.showIdeas(preview.count), disabled: false };
    return { label: IDEAS.showIdeas(0), disabled: true };
  }, [preview]);

  const message =
    refusal === 'digits'
      ? IDEAS.refusedDigits
      : refusal === 'too_short'
        ? IDEAS.tooShort
        : refusal === 'too_long'
          ? IDEAS.tooLong
          : shown.kind === 'error'
            ? IDEAS.countFailed
            : undefined;

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
      <View style={s.head}>
        <View style={s.field}>
          <SearchField
            value={q}
            onChangeText={setQ}
            label={IDEAS.searchLabel}
            placeholder={IDEAS.searchPlaceholder}
            autoFocus
            maxLength={100}
            searching={shown.kind === 'counting'}
            disabled={offline}
            disabledReason={offline ? IDEAS.searchOffline : undefined}
            caption={message}
            onSubmit={apply}
          />
        </View>
        <Button label={IDEAS.cancel} variant="tertiary" onPress={() => router.back()} />
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {shown.kind === 'ready' && shown.chips.length > 0 ? (
          <View style={s.group} accessibilityLabel={IDEAS.understood}>
            <Text variant="eyebrow">{IDEAS.understood}</Text>
            <View style={s.chips}>
              {shown.chips.map((c) => (
                <Text key={c.key} variant="small" style={s.chip}>
                  {c.label}
                </Text>
              ))}
            </View>
          </View>
        ) : null}
        <View style={s.titleRow}>
          <Text variant="title2" accessibilityRole="header">
            {IDEAS.filterTitle}
          </Text>
          <Button label={IDEAS.clearAll} variant="tertiary" onPress={() => setFilters({})} />
        </View>
        <Group title={IDEAS.rooms}>
          <FilterChips
            variant="room"
            chips={ROOMS.map((r) => ({ id: r, label: ROOM_LABEL[r] }))}
            selected={filters.room ?? []}
            onToggle={(id) => toggle('room', id, 13)}
          />
        </Group>
        {styles.length > 0 ? (
          <Group title={IDEAS.stylesGroup} hint={IDEAS.chooseUpTo(2)}>
            <FilterChips
              variant="style"
              chips={styles.map((st) => ({ id: st.slug, label: st.name }))}
              selected={filters.style ?? []}
              maxSelected={2}
              onToggle={(id) => toggle('style', id, 2)}
            />
          </Group>
        ) : null}
        {trades.length > 0 ? (
          <Group title={IDEAS.trades}>
            <FilterChips
              variant="search"
              chips={trades.map((t) => ({ id: t.slug, label: t.name }))}
              selected={filters.category ? [filters.category] : []}
              maxSelected={1}
              onToggle={(id) =>
                setFilters((f) => ({ ...f, category: f.category === id ? undefined : id }))
              }
            />
          </Group>
        ) : null}
        {areas.length > 0 ? (
          <Group title={IDEAS.areas} hint={IDEAS.chooseUpTo(5)}>
            <FilterChips
              variant="search"
              chips={areas.map((a) => ({ id: a.slug, label: a.name }))}
              selected={filters.locality ?? []}
              maxSelected={5}
              onToggle={(id) => toggle('locality', id, 5)}
            />
          </Group>
        ) : null}
        <Group title={IDEAS.pairsGroup}>
          <FilterChips
            variant="search"
            chips={[{ id: 'pairs', label: IDEAS.pairsOnly }]}
            selected={filters.pairs_only ? ['pairs'] : []}
            onToggle={() => setFilters((f) => ({ ...f, pairs_only: !f.pairs_only }))}
          />
        </Group>
      </ScrollView>
      <View style={s.footer}>
        <Button label={footer.label} onPress={apply} disabled={footer.disabled || offline} />
      </View>
    </SafeAreaView>
  );
}

function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={s.group}>
      <Text variant="eyebrow">{title}</Text>
      {hint ? (
        <Text variant="caption" tone="secondary">
          {hint}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    paddingHorizontal: size.gutter,
  },
  field: { flex: 1 },
  body: { paddingHorizontal: size.gutter, paddingBottom: space[24], gap: space[24] },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    backgroundColor: color.bgSubtle,
    paddingHorizontal: space[12],
    paddingVertical: space[4],
  },
  footer: { paddingHorizontal: size.gutter, paddingVertical: space[12] },
});
