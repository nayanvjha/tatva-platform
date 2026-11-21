import {
  CATALOGUE_CATEGORY_LABEL,
  CATALOGUE_COLOUR_LABEL,
  CATALOGUE_DATA_STATE_LABEL,
  CATALOGUE_MATERIAL_LABEL,
  type CatalogueItemPage,
  type CatalogueVariant,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { Bookmark, BookmarkCheck, ExternalLink, MessageSquareText } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, Image, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDay } from '@/lib/dates';
import { useLoad } from '@/lib/design';
import { useFeatures, featureOn } from '@/lib/features';
import { cityName, dimensionText, productsApi } from '@/lib/products';
import { signInFlow } from '@/lib/sign-in-flow';
import { useAppFlags } from '@/lib/boards';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { PushedScreen } from '../PushedScreen';
import { Banner, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { AskSupplierSheet } from './AskSupplierSheet';
import { ASK_APP, AVAILABILITY_APP, PRODUCTS_APP as C, PROVENANCE_APP } from './copy';
import { ProductRail } from './ProductRail';

const sizeOf = (v: CatalogueVariant) =>
  dimensionText({
    min_width_mm: v.width_mm,
    max_width_mm: v.width_mm,
    min_depth_mm: v.depth_mm,
    max_depth_mm: v.depth_mm,
    min_height_mm: v.height_mm,
    max_height_mm: v.height_mm,
  });

/** "Beds. Solid wood, walnut. japandi": the category, then the staff tags in words. */
export function detailsLine(p: CatalogueItemPage): string {
  const c = p.card;
  const tags = [
    ...c.materials.map((m) => CATALOGUE_MATERIAL_LABEL[m]),
    ...c.colours.map((x) => CATALOGUE_COLOUR_LABEL[x].toLowerCase()),
  ].join(', ');
  const styles = c.styles.map((s) => s.replace(/-/g, ' ')).join(', ');
  return [CATALOGUE_CATEGORY_LABEL[c.category], tags, styles].filter(Boolean).join('. ');
}

/**
 * EC-P-04 and EC-P-05 on the phone (EC-006, EC-017 on the web; D-EC-0607 puts the phone in 019):
 * the gallery at the screen's width (one photo decoded at a time), each photo's credit from the
 * written permission, name, brand, data state and the honest price line, the details, every size
 * with where it came from, availability by city with its date and source, the supplier's public
 * details, "Save to a board" (D-EC-1902, while boards are on) and "Ask the supplier" (when the
 * supplier can take questions, D-EC-1707), then the Similar and Goes well with rails. No price
 * (D-EC-0601), no cart (D-EC-12).
 */
export function ProductScreen({ id }: { id: string }) {
  const { data, error, reload } = useLoad(() => productsApi.item(id), `product:${id}`);
  const offline = useOffline();
  if (!data) {
    const gone = error instanceof ApiError && (error.status === 404 || error.code === 'NOT_FOUND');
    return (
      <PushedScreen title={C.backTitle}>
        {gone ? (
          <View style={styles.block}>
            <Text variant="title2">{C.gone}</Text>
            <Text variant="bodyLg" tone="secondary">
              {C.goneBody}
            </Text>
          </View>
        ) : error ? (
          <View style={styles.block}>
            <Banner tone="neutral" title={offline ? C.offline : C.failed} />
            <Button label={C.tryAgain} variant="secondary" onPress={reload} />
          </View>
        ) : (
          <Skeleton preset="image" />
        )}
      </PushedScreen>
    );
  }
  return <ProductPage page={data} />;
}

function ProductPage({ page }: { page: CatalogueItemPage }) {
  const p = page;
  const c = p.card;
  const { width } = useWindowDimensions();
  const photo = Math.min(width, size.readingMax) - size.gutter * 2;
  const { state } = useAuth();
  const flags = useAppFlags();
  const features = useFeatures();
  const boardsOn = flags.boards || featureOn(features, 'collections');
  const save = useSaveToBoard(`/products/${c.id}`, { toastAction: 'see_board' });
  const saved = save.saved.has(c.id);
  const [asking, setAsking] = useState(false);
  const label = (vid: string) => p.variants.find((v) => v.id === vid)?.label ?? '';
  const signedIn = state.kind === 'signed_in';

  const ask = () => {
    if (!signedIn) {
      signInFlow.startGated(ASK_APP.signInReason, `/products/${c.id}`);
      router.push('/sign-in');
      return;
    }
    setAsking(true);
  };

  return (
    <PushedScreen title={c.name}>
      <View style={styles.galleryBox} accessibilityLabel={C.gallery}>
        {p.gallery.length === 0 ? (
          <View style={[styles.photo, styles.noPhoto, { width: photo, height: photo * 0.75 }]}>
            <Text variant="small" tone="tertiary">
              {C.noPhoto}
            </Text>
          </View>
        ) : (
          <FlatList
            horizontal
            data={p.gallery}
            keyExtractor={(g) => g.image.file_id}
            showsHorizontalScrollIndicator={false}
            initialNumToRender={1}
            windowSize={2}
            snapToInterval={photo + space[8]}
            decelerationRate="fast"
            contentContainerStyle={styles.galleryRow}
            renderItem={({ item, index }) => (
              <View style={styles.galleryItem}>
                <Image
                  source={{ uri: item.image.url }}
                  accessibilityLabel={`${item.image.alt || c.name}. ${C.photoOf(index + 1, p.gallery.length)}`}
                  style={[styles.photo, { width: photo, height: photo * 0.75 }]}
                  resizeMode="cover"
                  fadeDuration={0}
                />
                {item.credit ? (
                  <Text variant="caption" tone="tertiary">
                    {item.credit}
                  </Text>
                ) : null}
              </View>
            )}
          />
        )}
      </View>

      <View style={styles.block}>
        <Text variant="small" tone="secondary">
          {c.brand}
        </Text>
        <Text variant="title1" accessibilityRole="header">
          {c.name}
        </Text>
        <Text variant="small" tone="secondary">
          {CATALOGUE_DATA_STATE_LABEL[c.data_state]}
        </Text>
        <Text variant="small" tone="tertiary">
          {C.price}
        </Text>
      </View>

      <View style={styles.actions}>
        {boardsOn ? (
          <Button
            label={saved ? C.saved : C.save}
            icon={saved ? BookmarkCheck : Bookmark}
            variant="secondary"
            onPress={() =>
              save.open({
                productId: c.id,
                roomType: null,
                imageUrl: c.cover?.image.url ?? null,
                title: c.name,
              })
            }
            testID="product-save"
          />
        ) : null}
        {p.supplier?.takes_enquiries ? (
          <Button
            label={signedIn ? ASK_APP.button : ASK_APP.signIn}
            icon={MessageSquareText}
            variant={boardsOn ? 'primary' : 'secondary'}
            onPress={ask}
            testID="product-ask"
          />
        ) : null}
      </View>

      {p.description ? <Text variant="bodyLg">{p.description}</Text> : null}

      <Section title={C.details}>
        <Text variant="body">{detailsLine(p)}</Text>
      </Section>

      <Section title={C.sizesTitle(p.variants.length)}>
        {p.variants.map((v) => (
          <View key={v.id} style={styles.line}>
            <Text variant="label">{v.label}</Text>
            <Text variant="body">{sizeOf(v)}</Text>
            <Text variant="caption" tone="tertiary">
              {PROVENANCE_APP[v.size_provenance]}
            </Text>
            {v.finishes.length ? (
              <Text variant="caption" tone="secondary">
                {`${C.finishes}: ${v.finishes.map((f) => f.label).join(', ')}`}
              </Text>
            ) : null}
          </View>
        ))}
      </Section>

      <Section title={C.availability}>
        {p.availability.length === 0 ? (
          <Text variant="body" tone="secondary">
            {C.noAvailability}
          </Text>
        ) : (
          p.availability.map((a) => (
            <View key={`${a.variant_id}-${a.city}`} style={styles.line}>
              <Text variant="body">
                {`${AVAILABILITY_APP[a.status]} in ${cityName(a.city)}${
                  p.variants.length > 1 ? ` (${label(a.variant_id)})` : ''
                }.`}
              </Text>
              <Text variant="caption" tone="tertiary">
                {C.asOf(formatDay(a.as_of), a.source)}
              </Text>
            </View>
          ))
        )}
      </Section>

      <Section title={C.supplier}>
        {p.supplier ? (
          <View style={styles.line}>
            <Text variant="body">
              {`${p.supplier.name}${p.supplier.city ? `, ${cityName(p.supplier.city)}` : ''}.`}
            </Text>
            {p.supplier.verified_on ? (
              <Text variant="caption" tone="tertiary">
                {C.supplierVerified(formatDay(p.supplier.verified_on))}
              </Text>
            ) : null}
            {p.supplier.public_url ? (
              <Button
                label={C.visit}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                trailingIcon={ExternalLink}
                accessibilityHint={C.visitHelp}
                onPress={() => void Linking.openURL(p.supplier!.public_url!)}
              />
            ) : null}
          </View>
        ) : (
          <Text variant="body" tone="secondary">
            {C.noSupplier}
          </Text>
        )}
      </Section>

      <ProductRail title={C.similar} help={C.similarHelp} cards={p.similar} testID="rail-similar" />
      <ProductRail title={C.related} help={C.relatedHelp} cards={p.related} testID="rail-related" />
      {p.supplier?.takes_enquiries ? (
        <AskSupplierSheet
          visible={asking}
          onClose={() => setAsking(false)}
          productId={c.id}
          supplierName={p.supplier.name}
        />
      ) : null}
      {save.sheet}
    </PushedScreen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.block}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  actions: { gap: space[12] },
  line: { gap: space[2] },
  galleryBox: { gap: space[4] },
  galleryRow: { gap: space[8] },
  galleryItem: { gap: space[4] },
  photo: { borderRadius: radius.img, backgroundColor: color.bgSubtle },
  noPhoto: { alignItems: 'center', justifyContent: 'center' },
});
