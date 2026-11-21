import { CATALOGUE_ROOM_SHORTCUTS, type CatalogueCategoryList } from '@tatva/contracts';
import { router } from 'expo-router';
import { MessageSquareText, PackageSearch } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useLoad } from '@/lib/design';
import { productsApi } from '@/lib/products';
import { space } from '@/theme';
import { Button } from '../Button';
import { FilterChip, ListRow } from '../Display';
import { EmptyState } from '../EmptyState';
import { SearchField } from '../SearchField';
import { Banner, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { PRODUCTS_APP as C, ASK_APP } from './copy';

/** The browse screen for a category or a search (EC-P-02, EC-P-03). */
export const browseHref = (params: { q?: string; category?: string }) => {
  const parts = Object.entries(params)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  return parts.length ? `/products/browse?${parts.join('&')}` : '/products/browse';
};

/**
 * EC-P-01 on the phone: the Products segment of the Ideas tab (D-EC-11, EC-S-07). Search when
 * `product_search` is on (otherwise one honest line), "Search by photo is not set up yet" while the
 * image index is not set up (D-EC-0606), "Shop by room" chips that narrow the category rows, and
 * every category with a listed product and its count. A signed-in member also gets "Your questions
 * to suppliers". An empty catalogue says why it is empty (written permission, D-EC-05).
 */
export function ProductsHome({ segments }: { segments?: React.ReactNode }) {
  const { state } = useAuth();
  const offline = useOffline();
  const { data, error, reload } = useLoad<CatalogueCategoryList>(
    () => productsApi.categories(),
    'products:categories',
  );
  const [q, setQ] = useState('');
  const [room, setRoom] = useState<string | null>(null);
  const rows = useMemo(() => {
    if (!data) return [];
    const inRoom = room ? CATALOGUE_ROOM_SHORTCUTS.find((r) => r.id === room)?.categories : null;
    return data.categories.filter((c) => c.count > 0 && (!inRoom || inRoom.includes(c.category)));
  }, [data, room]);
  const submit = () => {
    const text = q.trim();
    if (text.length >= 2) router.push(browseHref({ q: text }));
  };

  return (
    <View style={styles.body}>
      {segments}
      <Text variant="small" tone="secondary">
        {C.lede}
      </Text>
      {data?.text_search ? (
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
      ) : null}
      {data && !data.text_search ? (
        <Text variant="small" tone="secondary">
          {C.searchOff}
        </Text>
      ) : null}
      {data && data.visual_search === 'not_set_up' ? (
        <Text variant="caption" tone="tertiary">
          {C.photoSearch}
        </Text>
      ) : null}
      {error && !data ? (
        <View style={styles.block}>
          <Banner tone="neutral" title={offline ? C.offline : C.failed} />
          <Button label={C.tryAgain} variant="secondary" onPress={reload} />
        </View>
      ) : null}
      {!data && !error ? <Skeleton preset="row" /> : null}
      {data && data.total === 0 ? (
        <EmptyState icon={PackageSearch} title={C.title} body={C.emptyCatalogue} />
      ) : null}
      {data && data.total > 0 ? (
        <>
          <View style={styles.block}>
            <Text variant="title3" accessibilityRole="header">
              {C.rooms}
            </Text>
            <View style={styles.chips}>
              <FilterChip
                single
                label={C.allCategories}
                selected={room === null}
                onPress={() => setRoom(null)}
              />
              {CATALOGUE_ROOM_SHORTCUTS.map((r) => (
                <FilterChip
                  key={r.id}
                  single
                  label={r.label}
                  selected={room === r.id}
                  onPress={() => setRoom(r.id)}
                />
              ))}
            </View>
          </View>
          <View style={styles.block}>
            <Text variant="title3" accessibilityRole="header">
              {C.categories}
            </Text>
            {rows.length === 0 ? (
              <Text variant="small" tone="secondary">
                {C.emptyCategory}
              </Text>
            ) : (
              rows.map((c) => (
                <ListRow
                  key={c.category}
                  title={c.label}
                  value={String(c.count)}
                  accessibilityLabel={`${c.label}, ${C.count(c.count)}`}
                  onPress={() => router.push(browseHref({ category: c.category }))}
                  testID={`category-${c.category}`}
                />
              ))
            )}
          </View>
        </>
      ) : null}
      {state.kind === 'signed_in' ? (
        <ListRow
          icon={MessageSquareText}
          title={ASK_APP.mine}
          onPress={() => router.push('/products/enquiries')}
          testID="my-supplier-enquiries"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[24] },
  block: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
