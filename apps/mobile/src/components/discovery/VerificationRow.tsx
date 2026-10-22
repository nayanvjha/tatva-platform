import { verifiedLine, type PublicCheck } from '@tatva/core';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { VerifiedBadge } from '../Display';
import { Text } from '../Text';
import { FACTS } from './copy';

/**
 * The verification row on H-32: the full badge, the verified line (DISCOVERY-012) and a chevron,
 * at least 56 high; it opens "What Tatva checked" (H-33).
 */
export function VerificationRow({
  checks,
  verifiedAt,
  onPress,
}: {
  checks: readonly PublicCheck[];
  verifiedAt: string;
  onPress: () => void;
}) {
  const line = verifiedLine(checks, verifiedAt);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={FACTS.rowLabel}
      accessibilityHint={line ?? undefined}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.texts}>
        <VerifiedBadge />
        {line ? (
          <Text variant="small" tone="secondary">
            {line}
          </Text>
        ) : null}
      </View>
      <ChevronRight
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textTertiary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    paddingVertical: space[8],
  },
  pressed: { backgroundColor: color.bgSubtle },
  texts: { flex: 1, gap: space[8], alignItems: 'flex-start' },
});
