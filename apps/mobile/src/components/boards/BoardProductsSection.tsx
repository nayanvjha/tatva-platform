import type { BoardProductItem } from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { boardsApi, forgetBoard } from '@/lib/boards';
import { space } from '@/theme';
import { Button } from '../Button';
import { PRODUCTS_APP } from '../products/copy';
import { ProductTile } from '../products/ProductTile';
import { RAIL_TILE } from '../products/ProductRail';
import { Text } from '../Text';
import { BOARDS } from './copy';

/**
 * EC-019 (D-EC-1902): the products saved to a board, read through `GET /boards/{id}/products`
 * beside the board (never inside `BoardDetail.items`, which installed builds parse strictly). A
 * failed read leaves the section out and never fails the board. `refresh` reads again after the
 * board loads and reloads (B-02 calls it with its own reads).
 */
export function useBoardProducts(boardId: string, enabled: boolean) {
  const [items, setItems] = useState<BoardProductItem[]>([]);
  const seq = useRef(0);
  const refresh = useCallback(() => {
    if (!enabled) return;
    const mine = ++seq.current;
    boardsApi.products(boardId).then(
      (r) => {
        if (mine === seq.current) setItems(r.product_items);
      },
      () => {
        if (mine === seq.current) setItems([]);
      },
    );
  }, [boardId, enabled]);
  const remove = useCallback(
    async (item: BoardProductItem) => {
      try {
        await boardsApi.removeItem(boardId, item.id);
      } catch (err) {
        // Already removed on another device: the row simply goes.
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      }
      forgetBoard(boardId);
      setItems((list) => list.filter((i) => i.id !== item.id));
    },
    [boardId],
  );
  return { items, refresh, remove };
}

/**
 * B-02 "Products" (EC-019): each saved product as a card that opens its page, and "Remove" for the
 * owner. A product that is no longer listed keeps its name and brand from the snapshot and says so;
 * it cannot be opened. No price (D-EC-0601).
 */
export function BoardProductsSection({
  items,
  canWrite,
  onRemove,
}: {
  items: readonly BoardProductItem[];
  canWrite: boolean;
  onRemove: (item: BoardProductItem) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <View style={styles.section} testID="board-products">
      <Text variant="label" accessibilityRole="header">
        {BOARDS.products(items.length)}
      </Text>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(i) => i.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        initialNumToRender={3}
        windowSize={3}
        renderItem={({ item }) => (
          <View style={styles.item}>
            {item.product ? (
              <ProductTile
                card={item.product}
                width={RAIL_TILE}
                onPress={() => router.push(`/products/${item.product_id}`)}
              />
            ) : (
              <View style={[styles.gone, { width: RAIL_TILE }]}>
                <Text variant="label" numberOfLines={2}>
                  {item.snapshot.title ?? PRODUCTS_APP.backTitle}
                </Text>
                {item.snapshot.professional_name ? (
                  <Text variant="caption" tone="secondary" numberOfLines={1}>
                    {item.snapshot.professional_name}
                  </Text>
                ) : null}
                <Text variant="caption" tone="tertiary">
                  {PRODUCTS_APP.gone}
                </Text>
              </View>
            )}
            {canWrite ? (
              <Button
                label={BOARDS.removeProduct}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                loading={busy === item.id}
                accessibilityLabel={`${BOARDS.removeProduct}: ${
                  item.product?.name ?? item.snapshot.title ?? ''
                }`}
                onPress={() => {
                  setBusy(item.id);
                  void onRemove(item)
                    .catch(() => undefined)
                    .finally(() => setBusy(null));
                }}
              />
            ) : null}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[8] },
  row: { gap: space[12] },
  item: { gap: space[4] },
  gone: { gap: space[4], paddingVertical: space[8] },
});
