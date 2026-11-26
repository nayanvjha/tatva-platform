import type { CollectionFacets, CollectionItemCard, CollectionSummary } from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { track } from '@/lib/analytics';
import { useAppFlags } from '@/lib/boards';
import {
  activeChips,
  designHref,
  filterCount,
  loadItems,
  removeChip,
  saveTarget,
  type Filters,
} from '@/lib/collections';
import { space } from '@/theme';
import { Button } from '../Button';
import { FilterChip } from '../Display';
import { MasonryGrid, type MasonryStatus } from '../canvas/MasonryGrid';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { collectionItem } from './CollectionTile';
import { COLLECTIONS } from './copy';

const EMPTY_FACETS: CollectionFacets = { nodes: [], style: [], colour: [], material: [] };

/**
 * G-08 tasks 4 and 6: one listing (node, child or named collection). Children as chips under the
 * title, the active filters as removable chips, a Filters bottom sheet (sub-collection, style,
 * colour by name, material, room size, real projects only, hide AI images, sort), and a windowed
 * masonry list on the signed cursor with pull to refresh and the end-of-list line. The first page
 * of each opened listing is kept for 24 hours and shown offline with the banner (task 7).
 */
export function CollectionList({
  collection,
  title,
  initial,
  returnTo,
}: {
  collection: CollectionSummary;
  title: string;
  initial: Filters;
  returnTo: string;
}) {
  const flags = useAppFlags();
  const saver = useSaveToBoard(returnTo, { toastAction: 'see_board' });
  const [filters, setFilters] = useState<Filters>(initial);
  const [draft, setDraft] = useState<Filters>(initial);
  const [items, setItems] = useState<CollectionItemCard[]>([]);
  const [facets, setFacets] = useState<CollectionFacets>(EMPTY_FACETS);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<MasonryStatus>('loading');
  const [offline, setOffline] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const first = useCallback(
    (f: Filters) =>
      loadItems(collection.slug, f, null).then(
        (r) => {
          setItems(r.page.data);
          setFacets(r.page.facets);
          setCursor(r.page.next_cursor);
          setOffline(r.offline);
          setStatus(r.page.data.length === 0 ? 'empty' : r.page.next_cursor ? 'loaded' : 'end');
        },
        () => setStatus('error'),
      ),
    [collection.slug],
  );

  useEffect(() => {
    void first(filters);
  }, [first, filters]);

  const more = useCallback(async () => {
    if (!cursor || status === 'loading' || offline) return;
    try {
      const r = await loadItems(collection.slug, filters, cursor);
      setItems((x) => [...x, ...r.page.data.filter((y) => !x.some((z) => z.id === y.id))]);
      setCursor(r.page.next_cursor);
      setStatus(r.page.next_cursor ? 'loaded' : 'end');
    } catch {
      setStatus('error');
    }
  }, [collection.slug, cursor, filters, offline, status]);

  const apply = (next: Filters) => {
    for (const k of Object.keys(next) as (keyof Filters)[])
      if (JSON.stringify(next[k]) !== JSON.stringify(filters[k]))
        track(
          'collection_filter_applied',
          { filter: k === 'real_projects_only' ? 'real_only' : k },
          'COL-02',
        );
    setStatus('loading');
    setFilters(next);
  };

  const grid = useMemo(
    () =>
      items.map((c) => {
        const target = saveTarget(c);
        return collectionItem(c, {
          onPress: () => router.push(designHref(c.id)),
          onSave: flags.boards && target && !offline ? () => saver.open(target) : undefined,
          saved: target
            ? saver.saved.has(
                ('libraryDesignId' in target ? target.libraryDesignId : target.portfolioImageId) ??
                  '',
              )
            : false,
        });
      }),
    [items, flags.boards, offline, saver],
  );

  const toggle = (key: 'style' | 'colour' | 'material', slug: string) =>
    setDraft((d) => {
      const list = d[key] ?? [];
      const next = list.includes(slug) ? list.filter((x) => x !== slug) : [...list, slug];
      const out = { ...d };
      if (next.length) out[key] = next;
      else delete out[key];
      return out;
    });

  const header = (
    <View style={styles.header}>
      <Text variant="title1" accessibilityRole="header">
        {title}
      </Text>
      {offline ? (
        <Text variant="small" tone="secondary" testID="collections-offline">
          {COLLECTIONS.offline}
        </Text>
      ) : null}
      {facets.nodes.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {facets.nodes.map((n) => (
            <FilterChip
              key={n.slug}
              label={n.title}
              selected={filters.node === n.slug}
              single
              onPress={() =>
                apply(
                  filters.node === n.slug
                    ? removeChip(filters, 'node', n.slug)
                    : { ...filters, node: n.slug },
                )
              }
            />
          ))}
        </ScrollView>
      ) : null}
      <View style={styles.chips}>
        {activeChips(filters).map((c) => (
          <FilterChip
            key={`${c.key}:${c.value}`}
            label={`${c.label} ×`}
            selected
            onPress={() => apply(removeChip(filters, c.key, c.value))}
          />
        ))}
      </View>
      <Button
        label={COLLECTIONS.filtersCount(filterCount(filters))}
        variant="secondary"
        size="md"
        onPress={() => {
          setDraft(filters);
          setSheet(true);
        }}
      />
    </View>
  );

  const group = (
    key: 'style' | 'colour' | 'material',
    label: string,
    options: CollectionFacets['style'],
  ) =>
    options.length ? (
      <View style={styles.group}>
        <Text variant="label">{label}</Text>
        <View style={styles.chips}>
          {options.map((o) => (
            <FilterChip
              key={o.slug}
              label={`${o.title} (${o.count})`}
              selected={(draft[key] ?? []).includes(o.slug)}
              onPress={() => toggle(key, o.slug)}
            />
          ))}
        </View>
      </View>
    ) : null;

  return (
    <>
      <MasonryGrid
        items={grid}
        status={status}
        listLabel={COLLECTIONS.listFor(title)}
        header={header}
        offline={offline}
        onEndReached={() => void more()}
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          void first(filters).finally(() => setRefreshing(false));
        }}
        onRetry={() => {
          if (!items.length) setStatus('loading');
          void (items.length ? more() : first(filters));
        }}
        emptyVariant="empty"
        emptyReason="no_results"
        filtered={filterCount(filters) > 0}
        onEmptyAction={() => apply({})}
      />
      <BottomSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        title={COLLECTIONS.filters}
        footer={
          <Button
            label={COLLECTIONS.apply}
            onPress={() => {
              setSheet(false);
              apply(draft);
            }}
          />
        }
      >
        {group('style', COLLECTIONS.style, facets.style)}
        {group('colour', COLLECTIONS.colour, facets.colour)}
        {group('material', COLLECTIONS.material, facets.material)}
        <View style={styles.group}>
          <Text variant="label">{COLLECTIONS.roomSize}</Text>
          <View style={styles.chips}>
            {(['small', 'medium', 'large'] as const).map((s) => (
              <FilterChip
                key={s}
                label={COLLECTIONS.sizes[s]}
                single
                selected={draft.room_size === s}
                onPress={() =>
                  setDraft((d) =>
                    d.room_size === s ? removeChip(d, 'room_size', s) : { ...d, room_size: s },
                  )
                }
              />
            ))}
          </View>
        </View>
        <View style={styles.chips}>
          <FilterChip
            label={COLLECTIONS.realOnly}
            selected={draft.real_projects_only === true}
            onPress={() =>
              setDraft((d) =>
                d.real_projects_only
                  ? removeChip(d, 'real_projects_only', 'true')
                  : { ...d, real_projects_only: true },
              )
            }
          />
          <FilterChip
            label={COLLECTIONS.hideAi}
            selected={draft.hide_ai === true}
            onPress={() =>
              setDraft((d) =>
                d.hide_ai ? removeChip(d, 'hide_ai', 'true') : { ...d, hide_ai: true },
              )
            }
          />
        </View>
        <View style={styles.group}>
          <Text variant="label">{COLLECTIONS.sort}</Text>
          <View style={styles.chips}>
            {(['recommended', 'newest', 'most_saved'] as const).map((s) => (
              <FilterChip
                key={s}
                label={COLLECTIONS.sorts[s]}
                single
                selected={(draft.sort ?? 'recommended') === s}
                onPress={() =>
                  setDraft((d) =>
                    s === 'recommended' ? removeChip(d, 'sort', s) : { ...d, sort: s },
                  )
                }
              />
            ))}
          </View>
        </View>
        <Button label={COLLECTIONS.clear} variant="tertiary" onPress={() => setDraft({})} />
      </BottomSheet>
      {saver.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: space[12], paddingBottom: space[12] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  group: { gap: space[8], marginBottom: space[16] },
});
