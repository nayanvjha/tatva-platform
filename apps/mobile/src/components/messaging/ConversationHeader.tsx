import type { Counterpart } from '@tatva/contracts';
import { ChevronLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Avatar, VerifiedBadge } from '../Display';
import { IconButton } from '../IconButton';
import { Text } from '../Text';
import { HEADER } from './copy';

/**
 * The conversation header (51.6): height 64, avatar, name, the verified mark and one line
 * (trade and business for a professional, the locality for a homeowner). Tapping the name block
 * opens H-32; the badge opens H-33. One trailing action. No call icons, no "online" line. A former
 * member gets a neutral avatar, no badge, and nothing that acts on them.
 */
export function ConversationHeader({
  counterpart,
  subtitle,
  onBack,
  onOpenProfile,
  onOpenFacts,
  trailing,
}: {
  counterpart: Counterpart;
  /** "Interior Designer · Sethi Design Studio", or the homeowner's locality. */
  subtitle?: string | null;
  onBack: () => void;
  onOpenProfile?: () => void;
  onOpenFacts?: () => void;
  trailing?: ReactNode;
}) {
  const former = counterpart.is_former_member;
  const name = former
    ? HEADER.formerMember
    : counterpart.kind === 'professional'
      ? counterpart.display_name
      : (counterpart.name ?? HEADER.formerMember);
  const line = former ? HEADER.noLonger : subtitle;
  const professional = counterpart.kind === 'professional' && !former;
  return (
    <View style={styles.bar}>
      <IconButton icon={ChevronLeft} label="Back" onPress={onBack} />
      <Pressable
        accessibilityRole={professional && onOpenProfile ? 'link' : 'text'}
        accessibilityLabel={[name, professional ? 'verified' : null, line]
          .filter(Boolean)
          .join(', ')}
        onPress={professional ? onOpenProfile : undefined}
        style={styles.who}
      >
        <Avatar
          name={former ? '' : name}
          uri={
            professional && counterpart.kind === 'professional'
              ? (counterpart.cover?.url ?? null)
              : null
          }
          size="sm"
        />
        <View style={styles.text}>
          <View style={styles.nameRow}>
            <Text variant="label" numberOfLines={1} style={styles.name}>
              {name}
            </Text>
            {professional ? <VerifiedBadge compact onPress={onOpenFacts} /> : null}
          </View>
          {line ? (
            <Text variant="caption" tone="secondary" numberOfLines={1}>
              {line}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {former ? null : trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: space[4],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
    backgroundColor: color.surfaceRaised,
  },
  who: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
  text: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  name: { flexShrink: 1 },
});
