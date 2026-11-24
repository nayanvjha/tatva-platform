import { CATALOGUE_DATA_STATE_LABEL, type CatalogueCard } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { memo } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { PRODUCTS_APP } from './copy';

/** The spoken name of a product card: name, brand, data state and the honest price line. */
export function cardLabel(card: CatalogueCard): string {
  return [
    card.name,
    PRODUCTS_APP.by(card.brand),
    PRODUCTS_APP.sizes(card.size_count),
    CATALOGUE_DATA_STATE_LABEL[card.data_state],
    PRODUCTS_APP.price,
  ].join(', ');
}

/**
 * A product card on the phone (`ProductCard`, spec 2.2): the cover photo at the card's own width
 * (the API's thumbnail, so a low-end phone decodes a small image), the name, brand, size count,
 * data state and the honest price line. Never a price (D-EC-0601), never a cart (D-EC-12).
 */
export const ProductTile = memo(function ProductTile({
  card,
  width,
  onPress,
}: {
  card: CatalogueCard;
  width: number;
  onPress: () => void;
}) {
  const photo = { width, height: width };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={cardLabel(card)}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, { width }, pressed && styles.pressed]}
      testID={`product-tile-${card.id}`}
    >
      {card.cover ? (
        <Image
          source={{ uri: card.cover.image.url }}
          style={[styles.photo, photo]}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          fadeDuration={0}
        />
      ) : (
        <View style={[styles.photo, styles.noPhoto, photo]}>
          <Icon name="image-missing" size={size.iconMd} color={color.textTertiary} />
          <Text variant="caption" tone="tertiary">
            {PRODUCTS_APP.noPhoto}
          </Text>
        </View>
      )}
      <View style={styles.text}>
        <Text variant="label" numberOfLines={2}>
          {card.name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {card.brand}
        </Text>
        <Text variant="caption" tone="tertiary" numberOfLines={1}>
          {`${PRODUCTS_APP.sizes(card.size_count)} · ${CATALOGUE_DATA_STATE_LABEL[card.data_state]}`}
        </Text>
        <Text variant="caption" tone="tertiary" numberOfLines={1}>
          {PRODUCTS_APP.price}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  tile: { gap: space[8] },
  pressed: { opacity: 0.85 },
  photo: { borderRadius: radius.img, backgroundColor: color.bgSubtle },
  noPhoto: { alignItems: 'center', justifyContent: 'center', gap: space[4] },
  text: { gap: space[2] },
});
