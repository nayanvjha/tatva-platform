import type { ProfessionalCard } from '@tatva/contracts';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Avatar, SampleTag, VerifiedBadge } from '../../Display';
import { Text } from '../../Text';
import { STUDIO } from '../copy';

/**
 * PersonRow (ST-03 People, TC-4b, D-TC-64): one verified professional from discovery's public
 * card, by business name (or name), with the compact Verified mark, "Sample" where set, their main
 * trade and first area. The whole row is one 44 pt control that opens their profile. There is no
 * Follow button (Phase 8) and nothing beyond the card's own fields.
 */
export function PersonRow({ card, onPress }: { card: ProfessionalCard; onPress: () => void }) {
  const name = card.business_name ?? card.display_name;
  const trade = card.primary_category.name;
  const area = card.localities[0]?.name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={STUDIO.personLabel(name, trade, card.is_sample)}
      onPress={onPress}
      style={({ pressed }) => [s.row, pressed && s.pressed]}
    >
      <Avatar name={name} uri={card.cover?.url ?? null} />
      <View style={s.text}>
        <Text variant="label" numberOfLines={1}>
          {name}
        </Text>
        <View style={s.marks}>
          <VerifiedBadge compact />
          {card.is_sample ? <SampleTag /> : null}
        </View>
        <Text variant="small" tone="tertiary" numberOfLines={1}>
          {area ? `${trade}, ${area}` : trade}
        </Text>
      </View>
      <ChevronRight
        size={size.iconMd}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textTertiary}
      />
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[12],
    paddingHorizontal: size.gutter,
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  pressed: { backgroundColor: color.bgSubtle },
  text: { flex: 1, gap: space[4] },
  marks: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
});
