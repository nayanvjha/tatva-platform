import type { CatalogueCard } from '@tatva/contracts';
import { router } from 'expo-router';
import { FlatList, StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Text } from '../Text';
import { ProductTile } from './ProductTile';

/** Rail tiles: 136 wide, two and a bit on a 360 phone so the rail reads as scrollable. */
export const RAIL_TILE = space[80] + space[56];

/**
 * "Similar products" and "Goes well with" on the phone product page (EC-P-05): a short windowed
 * horizontal list (at most eight cards from the API), each opening its own product page.
 */
export function ProductRail({
  title,
  help,
  cards,
  testID,
}: {
  title: string;
  help: string;
  cards: readonly CatalogueCard[];
  testID?: string;
}) {
  if (cards.length === 0) return null;
  return (
    <View style={styles.section} testID={testID}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="small" tone="secondary">
        {help}
      </Text>
      <FlatList
        horizontal
        data={cards}
        keyExtractor={(c) => c.id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        initialNumToRender={3}
        windowSize={3}
        renderItem={({ item }) => (
          <ProductTile
            card={item}
            width={RAIL_TILE}
            onPress={() => router.push(`/products/${item.id}`)}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[8] },
  row: { gap: space[12] },
});
