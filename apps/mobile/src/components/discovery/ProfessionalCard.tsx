import type { ProfessionalCard as Card } from '@tatva/contracts';
import { MapPin } from 'lucide-react-native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { SampleTag, VerifiedBadge } from '../Display';
import { Bone } from '../pro/parts';
import { Text } from '../Text';
import { monogram, repliesIn, shortList } from './copy';

/** The cover box is 4:3 in every variant (kit k-procard__cover). */
const COVER = 4 / 3;
/** The rail card is 240 wide (prompt 07.1; 220 at 360). */
export const COMPACT_WIDTH = 240;

type Variant = 'list' | 'lead' | 'compact';

/**
 * ProfessionalCard (kit k-procard, DISCOVERY-007): cover, name, business, trades, the compact
 * Verified mark, area and years, and "Usually replies in" when known. The whole card is one
 * target named "{name}, {trade}, verified"; the badge is not a separate button. No rating,
 * price, phone or "featured" label exists. A cover that fails, or none, shows the trade monogram
 * on the subtle ground (H-30 "Long names, failed cover").
 */
export function ProfessionalCard({
  card,
  variant = 'list',
  onPress,
}: {
  card: Card;
  variant?: Variant;
  onPress?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const trades = card.categories.map((c) => c.name);
  const primary = card.primary_category.name;
  const areas = shortList(card.localities.map((l) => l.name));
  const n = card.years_experience;
  const years = n === null ? null : `${n} ${n === 1 ? 'year' : 'years'}`;
  const replies = repliesIn(card.first_reply_median_s);
  const compact = variant === 'compact';
  const uri = !failed ? card.cover?.url : undefined;
  const body = (
    <>
      <View style={[styles.cover, !uri && styles.coverMark]}>
        {uri ? (
          <Image
            source={{ uri }}
            style={styles.image}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
            accessible={false}
          />
        ) : (
          <Text variant="title1" tone="secondary" accessible={false}>
            {monogram(primary)}
          </Text>
        )}
      </View>
      <Text
        variant={variant === 'lead' ? 'title1' : compact ? 'title3' : 'title2'}
        numberOfLines={2}
      >
        {card.display_name}
      </Text>
      {card.business_name ? (
        <Text variant="small" tone="secondary" numberOfLines={1}>
          {card.business_name}
        </Text>
      ) : null}
      <Text variant="small" tone="secondary" numberOfLines={compact ? 1 : 2}>
        {shortList(trades, 3)}
      </Text>
      <View style={styles.marks}>
        <VerifiedBadge compact />
        {card.is_sample ? <SampleTag /> : null}
      </View>
      {areas ? (
        <View style={styles.loc}>
          <MapPin
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
          <Text variant="small" tone="tertiary" numberOfLines={1} style={styles.flex}>
            {areas}
          </Text>
        </View>
      ) : null}
      {years ? (
        <Text variant="small" tone="tertiary" style={styles.tabular}>
          {years}
        </Text>
      ) : null}
      {replies && !compact ? (
        <Text variant="caption" tone="tertiary">
          {replies}
        </Text>
      ) : null}
    </>
  );
  const label = `${card.display_name}, ${primary}, verified${card.is_sample ? ', sample' : ''}`;
  const style = [styles.card, compact && styles.compact];
  if (!onPress) {
    return (
      <View style={style} accessible accessibilityLabel={label}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [...style, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

/**
 * The card while loading: blocks in the final layout, so nothing shifts (H-30 skeleton). Screens
 * wrap a list of these in `Bones`, which holds them back for 300 ms and names the region.
 */
export function ProfessionalCardSkeleton({ variant = 'list' }: { variant?: Variant }) {
  return (
    <View
      style={[styles.card, variant === 'compact' && styles.compact]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.cover, styles.coverSkeleton]} />
      <Bone width="80%" height={space[24]} />
      <Bone width="40%" height={space[16]} />
      <Bone width="30%" height={space[16]} />
      <Bone width="55%" height={space[16]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.card,
    padding: space[20],
    gap: space[8],
    width: '100%',
  },
  compact: { padding: space[16], width: COMPACT_WIDTH },
  pressed: { backgroundColor: color.bgSubtle, transform: [{ scale: 0.98 }] },
  cover: {
    width: '100%',
    aspectRatio: COVER,
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space[12],
  },
  coverMark: {
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  coverSkeleton: { backgroundColor: color.bgSunken },
  image: { width: '100%', height: '100%' },
  loc: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  marks: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
});
