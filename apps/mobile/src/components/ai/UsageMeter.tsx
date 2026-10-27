import type { AiCapabilityStatus } from '@tatva/contracts';
import { Gauge } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { formatDay } from '@/lib/dates';
import { color, size, space } from '@/theme';
import { Text } from '../Text';
import { USAGE } from './copy';

/**
 * UsageMeter (prompt 68.6): uses left this period. It renders only when the API sends
 * `capabilities[c].remaining` (limits exist, OD-08); while limits are undecided there is no meter
 * and never an invented number. Low (at or under `warn_at`) turns to the warning tone with the
 * gauge icon and words, never colour alone; none is the AI-11 "Limit reached" panel, so the meter
 * draws nothing. No buy or upgrade control, ever.
 */
export function UsageMeter({
  status,
  kind = 'designs',
}: {
  status: AiCapabilityStatus | undefined | null;
  kind?: 'designs' | 'drafts';
}) {
  const n = status?.remaining;
  if (n === undefined || n === null || n <= 0) return null;
  const reset = status?.reset_at ? formatDay(status.reset_at) : null;
  const low = status?.warn_at !== undefined && n <= status.warn_at;
  if (low) {
    return (
      <View
        style={styles.row}
        testID="usage-meter"
        accessible
        accessibilityLabel={[USAGE.low(n), reset ? USAGE.resets(reset) : null]
          .filter(Boolean)
          .join('. ')}
      >
        <Gauge
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.warningText}
        />
        <Text variant="caption" style={styles.warn}>
          {USAGE.low(n)}
        </Text>
        {reset ? (
          <Text variant="caption" tone="tertiary">
            {USAGE.resets(reset)}
          </Text>
        ) : null}
      </View>
    );
  }
  return (
    <View style={styles.row} testID="usage-meter">
      <Text variant="caption" tone="secondary" style={styles.tabular}>
        {USAGE.plenty(n, kind, reset)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space[8],
    minHeight: size.target,
  },
  warn: { color: color.warningText, fontVariant: ['tabular-nums'] },
  tabular: { fontVariant: ['tabular-nums'] },
});
