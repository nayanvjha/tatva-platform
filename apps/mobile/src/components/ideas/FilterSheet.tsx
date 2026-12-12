import {
  IDEAS_PAGE,
  type Category,
  type IdeasSearchFilters,
  type Locality,
  type RoomType,
  type Style,
} from '@tatva/contracts';
import { track } from '@/lib/analytics';
import { ROOM_LABEL } from '@tatva/core';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from '@tatva/icons/native';
import { Button } from '@/components/Button';
import { Switch } from '@/components/Choice';
import { IconButton } from '@/components/IconButton';
import { BottomSheet } from '@/components/Overlays';
import { SearchField } from '@/components/SearchField';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { FilterChips } from '@/components/canvas/FilterChips';
import { discoveryApi } from '@/lib/discovery';
import { feedQueryFor, ideasApi } from '@/lib/ideas';
import { color, size, space } from '@/theme';
import { IDEAS } from './copy';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];
const DEBOUNCE_MS = 300;

/** `null` count: the server gave no exact number (more than a page, or a truncated count). */
type Preview = { kind: 'counting' } | { kind: 'ready'; count: number | null } | { kind: 'error' };

/**
 * The count for a set of filters. With text it is the search's own count (POST body only). With no
 * text POST /ideas/search refuses (it needs 2 to 100 characters), so the feed answers instead:
 * one page of the largest size; with no next page that page's length is exact, otherwise the
 * button reads "Show ideas" (sheet frame "Count failed": without a number it still applies).
 */
export function countIdeas(q: string, filters: IdeasSearchFilters): Promise<number | null> {
  if (q.trim().length > 0) {
    return ideasApi
      .search(q, filters, null, 1)
      .then((r) => (r.meta.truncated ? null : r.meta.result_count));
  }
  return ideasApi
    .list(feedQueryFor(filters), null, IDEAS_PAGE.max)
    .then((r) => (r.next_cursor ? null : r.data.length));
}

/**
 * C-03 "Filter ideas" bottom sheet (tatva-canvas `fsheet()`), opened from the Filters button on
 * C-01. Groups: Room (one), Style (up to 2, only while a style is active), Trade (one), Area (up
 * to 5, with "Find an area" narrowing the chips on this phone only) and "Only show before and
 * after". The head is the sheet's own: close at the start, the title, "Clear all" at the end.
 * The sticky button carries a live count 300 ms after the last change and works without typed
 * text. Offline the sheet is read-only under a "You're offline" banner with "Connect to search."
 * and the button disabled, still naming the last count it knows (A2 T-E11). A third style or a
 * sixth area does not select; the group's helper turns into a warning instead (A2 T-E08). Colour
 * or material is BLOCKED on the sheet and absent here. Mount it only while open: each opening
 * starts from `initial`. Design parity 033 (P1.5): the groups are exactly the fields
 * `IdeasSearchFilters` accepts; the reference's Colour and City wait on contract fields that do
 * not exist yet (colour families apply only through saved preferences, `prefs=2`).
 */
export function FilterSheet({
  q,
  initial,
  offline,
  knownCount = null,
  onClose,
  onApply,
}: {
  /** The active search text, or '' for a filters-only search. */
  q: string;
  initial: IdeasSearchFilters;
  offline: boolean;
  /** The exact count C-01 already has for `initial`, named on the disabled offline button. */
  knownCount?: number | null;
  onClose: () => void;
  /** The chosen filters and the names of their slugs ("style:japandi" to "Japandi"). */
  onApply: (filters: IdeasSearchFilters, labels: Record<string, string>) => void;
}) {
  const [filters, setFilters] = useState<IdeasSearchFilters>(initial);
  const [preview, setPreview] = useState<Preview>({ kind: 'counting' });
  const [styles, setStyles] = useState<Style[]>([]);
  const [trades, setTrades] = useState<Category[]>([]);
  const [areas, setAreas] = useState<Locality[]>([]);
  const [areaText, setAreaText] = useState('');
  /** The group whose cap was just met by one tap too many (C-03 Sheet, style limit). */
  const [limitHit, setLimitHit] = useState<'style' | 'locality' | null>(null);
  /** The last exact count, kept for the offline button. */
  const [lastCount, setLastCount] = useState<number | null>(knownCount);
  const seq = useRef(0);

  useEffect(() => {
    ideasApi.styles().then(
      (r) => setStyles(r.data),
      () => setStyles([]),
    );
    discoveryApi.trades().then(setTrades, () => setTrades([]));
    discoveryApi.localities().then(setAreas, () => setAreas([]));
  }, []);

  useEffect(() => {
    if (offline) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      setPreview({ kind: 'counting' });
      countIdeas(q, filters).then(
        (count) => {
          if (mine !== seq.current) return;
          setPreview({ kind: 'ready', count });
          setLastCount(count);
        },
        () => {
          if (mine === seq.current) setPreview({ kind: 'error' });
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [q, filters, offline]);

  const toggle = (key: 'style' | 'locality', id: string, max: number) => {
    const cur: string[] = filters[key] ?? [];
    if (cur.includes(id)) {
      if (limitHit === key) setLimitHit(null);
      setFilters({ ...filters, [key]: cur.filter((x) => x !== id) });
      return;
    }
    if (cur.length >= max) {
      setLimitHit(key);
      return;
    }
    setFilters({ ...filters, [key]: [...cur, id] });
  };

  const none = preview.kind === 'ready' && preview.count === 0;
  const footer = offline
    ? {
        label: lastCount ? IDEAS.showIdeas(lastCount) : IDEAS.showIdeasUncounted,
        disabled: true,
        loading: false,
      }
    : preview.kind === 'counting'
      ? { label: IDEAS.counting, disabled: true, loading: true }
      : none
        ? { label: IDEAS.noneMatch, disabled: true, loading: false }
        : preview.kind === 'ready' && preview.count !== null
          ? { label: IDEAS.showIdeas(preview.count), disabled: false, loading: false }
          : { label: IDEAS.showIdeasUncounted, disabled: false, loading: false };

  const apply = () => {
    const labels: Record<string, string> = {};
    for (const st of styles) labels[`style:${st.slug}`] = st.name;
    for (const t of trades) labels[`trade:${t.slug}`] = t.name;
    for (const a of areas) labels[`area:${a.slug}`] = a.name;
    // Only the names the chosen filters need travel with the search.
    const chosen = new Set([
      ...(filters.style ?? []).map((x) => `style:${x}`),
      ...(filters.category ? [`trade:${filters.category}`] : []),
      ...(filters.locality ?? []).map((x) => `area:${x}`),
    ]);
    // A2 (D-A2-04): counts per group, never the values or the text.
    track(
      'ideas_filter_applied',
      {
        room_count: (filters.room ?? []).length,
        style_count: (filters.style ?? []).length,
        trade_count: filters.category ? 1 : 0,
        area_count: (filters.locality ?? []).length,
        pairs_only: filters.pairs_only === true,
        with_text: q.trim().length > 0,
      },
      'C-03',
    );
    onApply(filters, Object.fromEntries(Object.entries(labels).filter(([k]) => chosen.has(k))));
  };

  const shownAreas = useMemo(() => {
    const t = areaText.trim().toLowerCase();
    const picked = filters.locality ?? [];
    return t
      ? areas.filter((a) => a.name.toLowerCase().includes(t) || picked.includes(a.slug))
      : areas;
  }, [areas, areaText, filters.locality]);

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={IDEAS.filterTitle}
      header={
        <View style={s.head}>
          <IconButton icon="close" label={IDEAS.closeFilters} onPress={onClose} />
          <Text variant="title3" accessibilityRole="header" style={s.title} numberOfLines={1}>
            {IDEAS.filterTitle}
          </Text>
          <Button
            label={IDEAS.clearAll}
            variant={none ? 'secondary' : 'tertiary'}
            size="sm"
            fullWidth={false}
            disabled={offline}
            onPress={() => {
              setLimitHit(null);
              setFilters({});
            }}
          />
        </View>
      }
      footer={
        <Button
          label={footer.label}
          onPress={apply}
          disabled={footer.disabled}
          loading={footer.loading}
          loadingLabel={IDEAS.counting}
        />
      }
    >
      {offline ? (
        <>
          <Banner tone="neutral" icon="offline" title={IDEAS.offlineTitle} />
          <Text variant="caption" tone="tertiary">
            {IDEAS.searchOfflineShort}
          </Text>
        </>
      ) : null}
      <Group title={IDEAS.rooms}>
        <FilterChips
          variant="room"
          wrap
          disabled={offline}
          chips={ROOMS.map((r) => ({ id: r, label: ROOM_LABEL[r] }))}
          selected={filters.room ?? []}
          onToggle={(id) =>
            setFilters((f) => ({
              ...f,
              room: f.room?.includes(id as RoomType) ? [] : [id as RoomType],
            }))
          }
        />
      </Group>
      {styles.length > 0 ? (
        <Group
          title={IDEAS.stylesGroup}
          hint={limitHit === 'style' ? IDEAS.styleLimitWarn : IDEAS.chooseUpTo(2)}
          warn={limitHit === 'style'}
        >
          <FilterChips
            variant="style"
            wrap
            disabled={offline}
            chips={styles.map((st) => ({ id: st.slug, label: st.name }))}
            selected={filters.style ?? []}
            onToggle={(id) => toggle('style', id, 2)}
          />
        </Group>
      ) : null}
      {trades.length > 0 ? (
        <Group title={IDEAS.trades}>
          <FilterChips
            variant="search"
            wrap
            disabled={offline}
            chips={trades.map((t) => ({ id: t.slug, label: t.name }))}
            selected={filters.category ? [filters.category] : []}
            onToggle={(id) =>
              setFilters((f) => ({ ...f, category: f.category === id ? undefined : id }))
            }
          />
        </Group>
      ) : null}
      {areas.length > 0 ? (
        <Group
          title={IDEAS.areas}
          hint={limitHit === 'locality' ? IDEAS.areaLimitWarn : IDEAS.chooseUpTo(5)}
          warn={limitHit === 'locality'}
        >
          <SearchField
            value={areaText}
            onChangeText={setAreaText}
            label={IDEAS.findArea}
            placeholder={IDEAS.findArea}
            disabled={offline}
          />
          <FilterChips
            variant="search"
            wrap
            disabled={offline}
            chips={shownAreas.map((a) => ({ id: a.slug, label: a.name }))}
            selected={filters.locality ?? []}
            onToggle={(id) => toggle('locality', id, 5)}
          />
        </Group>
      ) : null}
      <Group title={IDEAS.pairsGroup} last>
        <Switch
          label={IDEAS.pairsOnly}
          value={!!filters.pairs_only}
          disabled={offline}
          onChange={(on) => setFilters((f) => ({ ...f, pairs_only: on || undefined }))}
        />
      </Group>
    </BottomSheet>
  );
}

function Group({
  title,
  hint,
  warn = false,
  last = false,
  children,
}: {
  title: string;
  hint?: string;
  /** The helper reads as a warning with an icon (a cap was met). */
  warn?: boolean;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <View style={[s.group, last && s.groupLast]}>
      <Text variant="eyebrow" tone="secondary">
        {title}
      </Text>
      {hint && warn ? (
        <View style={s.warn} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Icon name="status-attention" size={size.iconSm} color={color.warningText} />
          <Text variant="caption" style={s.warnText}>
            {hint}
          </Text>
        </View>
      ) : hint ? (
        <Text variant="caption" tone="tertiary">
          {hint}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: space[8],
    paddingTop: space[8],
  },
  title: { flex: 1, minWidth: 0 },
  group: {
    gap: space[8],
    paddingBottom: space[20],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  warn: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  warnText: { flex: 1, color: color.warningText },
  groupLast: { borderBottomWidth: 0, paddingBottom: space[4] },
});
