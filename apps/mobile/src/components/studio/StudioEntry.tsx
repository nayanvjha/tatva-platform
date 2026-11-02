import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { track } from '@/lib/analytics';
import { useStudioEnabled } from '@/lib/studio';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { STUDIO } from './copy';

/**
 * The Design Studio entry on the Canvas tab (28-DESIGN-STUDIO doc 08, DS-01): an ivory card with a
 * gold eyebrow, the Spectral title and one line of body; the whole card is one button. Drawn only
 * while `GET /studio/status` answers on, so nothing shows before the answer or on a failed read.
 * It sits under the hero on both Canvas layouts: the Ideas feed (C-01) and Boards only (B-01, D-TC-04).
 */
export function StudioEntry({ screen = 'C-01' }: { screen?: 'C-01' | 'B-01' } = {}) {
  const enabled = useStudioEnabled();
  const reduce = useReducedMotion();
  if (!enabled) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={STUDIO.entryLabel}
      accessibilityHint={STUDIO.entryBody}
      testID="studio-entry"
      onPress={() => {
        track('studio_opened', { from: 'canvas' }, screen);
        router.push('/studio');
      }}
      style={({ pressed }) => [styles.card, pressed && !reduce && styles.pressed]}
    >
      <View style={styles.texts}>
        <Text variant="eyebrow" style={styles.eyebrow}>
          {STUDIO.entryEyebrow}
        </Text>
        <Text variant="title2">{STUDIO.title}</Text>
        <Text variant="small" tone="secondary">
          {STUDIO.entryBody}
        </Text>
      </View>
      <ChevronRight
        size={size.iconMd}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    marginHorizontal: size.gutter,
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
  pressed: { transform: [{ scale: 0.98 }], backgroundColor: color.bgSubtle },
  texts: { flex: 1, minWidth: 0, gap: space[4] },
  eyebrow: { color: color.actionPrimary },
});
