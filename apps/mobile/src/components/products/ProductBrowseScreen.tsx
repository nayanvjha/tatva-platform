import {
  CATALOGUE_CATEGORY_LABEL,
  CatalogueCategory,
  type CatalogueBrowseResult,
  type CatalogueBrowseSort,
  type CatalogueCard,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { PackageSearch } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NetworkError } from '@/lib/api';
import { productsApi, type ProductQuery } from '@/lib/products';
import { color, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { FilterChip } from '../Display';
import { EmptyState } from '../EmptyState';
import { SearchField } from '../SearchField';
import { Banner, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { PRODUCTS_APP as C } from './copy';
import { ProductTile } from './ProductTile';

/** The two-column grid's tile width for a window, inside the gutters, never wider than a tablet column. */
export function tileWidth(windowWidth: number): number {
  const column = Math.min(windowWidth, size.readingMax) - size.gutter * 2;
  return Math.floor((column - space[12]) / 2);
}

const SORTS: readonly CatalogueBrowseSort[] = ['relevance', 'name', 'newest', 'width'];

type Load =
  | { kind: 'loading' }
  | { kind: 'error'; offline: boolean }
  | { kind: 'ready'; result: CatalogueBrowseResult; cards: CatalogueCard[]; more: boolean };

/**
 * EC-P-02 and EC-P-03 on the phone: one category or a search, as a windowed two-column grid that
 * loads the next 24 as the person nears the end (low-end Android: a few rows rendered at a time,
 * thumbnails at the tile's width). Filters are chips: sort (best match only with a search),
 * Verified only, Available in Gurugram, and the categories the results hold (from the server's
 * counts, so a chip never leads to an empty page). No price sort or band (D-EC-0601).
 */
export function ProductBrowseScreen({
  initialQ,
  initialCategory,
}: {
  initialQ?: string;
  initialCategory?: string;
}) {
  const offline = useOffline();
  const { width } = useWindowDimensions();
  const tile = tileWidth(width);
  const category = CatalogueCategory.safeParse(initialCategory);
  const [q, setQ] = useState(initialQ ?? '');
  const [query, setQueryState] = useState<ProductQuery>({
    ...(initialQ && initialQ.trim().length >= 2 ? { q: initialQ.trim(), sort: 'relevance' } : {}),
    ...(category.success ? { category: category.data } : {}),
  });
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const seq = useRef(0);

  const fetchPage = useCallback((qy: ProductQuery, page: number, prev: CatalogueCard[]) => {
    const mine = ++seq.current;
    return productsApi
      .browse({ ...qy, ...(page > 1 ? { page } : {}) })
      .then(
        (result) => {
          if (mine !== seq.current) return;
          const cards = [...prev, ...result.data];
          setLoad({ kind: 'ready', result, cards, more: cards.length < result.total });
        },
        (e: unknown) => {
          // A later page that fails keeps the cards already shown; the list simply stops.
          if (mine !== seq.current || page > 1) return;
          setLoad({ kind: 'error', offline: e instanceof NetworkError });
        },
      )
      .finally(() => {
        if (mine === seq.current) setLoadingMore(false);
      });
  }, []);

  useEffect(() => {
    void fetchPage(query, 1, []);
  }, [query, fetchPage]);

  // Every new query shows the loading state at once, then reads page 1 (the effect above).
  const setQuery = (next: ProductQuery | ((cur: ProductQuery) => ProductQuery)) => {
    setLoad({ kind: 'loading' });
    setQueryState(next);
  };

  const more = () => {
    if (load.kind !== 'ready' || !load.more || loadingMore) return;
    setLoadingMore(true);
    void fetchPage(query, load.result.page + 1, load.cards);
  };
  const set = (patch: Partial<ProductQuery>) => setQuery((cur) => ({ ...cur, ...patch }));
  const submit = () => {
    const text = q.trim();
    if (text.length < 2) {
      setQuery(({ q: _drop, sort, ...rest }) => ({
        ...rest,
        ...(sort && sort !== 'relevance' ? { sort } : {}),
      }));
      return;
    }
    set({ q: text, sort: 'relevance' });
  };
  const filtered =
    !!query.verified_only || !!query.in_city || (!!query.category && !category.success);
  const title = category.success ? CATALOGUE_CATEGORY_LABEL[category.data] : C.title;
  const sort = query.sort ?? (query.q ? 'relevance' : 'name');

  const header = (
    <View style={styles.header}>
      <SearchField
        label={C.searchLabel}
        placeholder={C.searchPlaceholder}
        value={q}
        onChangeText={setQ}
        onSubmit={submit}
        maxLength={80}
        disabled={offline}
        disabledReason={C.offline}
      />
      <View style={styles.chips} accessibilityLabel={C.sortLabel}>
        {SORTS.filter((s) => s !== 'relevance' || query.q).map((s) => (
          <FilterChip
            key={s}
            single
            label={C.sort[s]}
            selected={sort === s}
            onPress={() => set({ sort: s })}
          />
        ))}
      </View>
      <View style={styles.chips}>
        <FilterChip
          label={C.verifiedOnly}
          selected={!!query.verified_only}
          onPress={() => set({ verified_only: query.verified_only ? undefined : true })}
        />
        <FilterChip
          label={C.inCity}
          selected={!!query.in_city}
          onPress={() => set({ in_city: query.in_city ? undefined : 'gurugram' })}
        />
        {!category.success && load.kind === 'ready'
          ? load.result.facets.categories
              .filter((f) => f.count > 0)
              .map((f) => (
                <FilterChip
                  key={f.value}
                  label={`${f.label} (${f.count})`}
                  selected={query.category === f.value}
                  onPress={() =>
                    set({
                      category:
                        query.category === f.value
                          ? undefined
                          : (f.value as ProductQuery['category']),
                    })
                  }
                />
              ))
          : null}
      </View>
      {load.kind === 'ready' ? (
        <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
          {C.count(load.result.total)}
        </Text>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" title={title} />
      <FlatList
        data={load.kind === 'ready' ? load.cards : []}
        keyExtractor={(c) => c.id}
        numColumns={2}
        columnWrapperStyle={styles.columns}
        contentContainerStyle={styles.list}
        ListHeaderComponent={header}
        initialNumToRender={6}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        onEndReachedThreshold={0.6}
        onEndReached={more}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <ProductTile
            card={item}
            width={tile}
            onPress={() => router.push(`/products/${item.id}`)}
          />
        )}
        ListEmptyComponent={
          load.kind === 'loading' ? (
            <Skeleton preset="card" />
          ) : load.kind === 'error' ? (
            <View style={styles.block}>
              <Banner tone="neutral" title={load.offline ? C.offline : C.failed} />
              <Button
                label={C.tryAgain}
                variant="secondary"
                onPress={() => setQuery((cur) => ({ ...cur }))}
              />
            </View>
          ) : (
            <View style={styles.block}>
              <EmptyState
                icon={PackageSearch}
                title={C.empty}
                body={category.success && !filtered ? C.emptyCategory : C.emptyCatalogue}
              />
              {filtered ? (
                <Button
                  label={C.clear}
                  variant="secondary"
                  onPress={() =>
                    setQuery({
                      ...(query.q ? { q: query.q } : {}),
                      ...(category.success ? { category: category.data } : {}),
                    })
                  }
                />
              ) : null}
            </View>
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator
              accessibilityLabel={C.loadingMore}
              color={color.textSecondary}
              style={styles.footer}
            />
          ) : null
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  list: { paddingHorizontal: size.gutter, paddingBottom: space[48], gap: space[16] },
  columns: { gap: space[12] },
  header: { gap: space[12], paddingTop: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  block: { gap: space[12] },
  footer: { paddingVertical: space[16] },
});
