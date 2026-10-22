import { checkRows, type PublicCheck } from '@tatva/core';
import { CheckCircle2 } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Bone } from '../pro/parts';
import { Text } from '../Text';
import { FACTS, PROFILE } from './copy';

export type FactsState = 'ready' | 'loading' | 'failed';

/**
 * "What Tatva checked" (H-33): a sheet on phones, a centred panel from 768. One row per check
 * (title, meaning, date line, from @tatva/core so the web reads the same), then what verification
 * does not mean, the no-payment line and the two links. Types and dates only, never a number or
 * a document (DISCOVERY-014).
 */
export function FactsSheet({
  visible,
  onClose,
  firstName,
  checks,
  verifiedAt,
  verifiedMonth,
  state = 'ready',
  onOrdering,
  onHowItWorks,
  offline = false,
}: {
  visible: boolean;
  onClose: () => void;
  firstName: string;
  checks: readonly PublicCheck[];
  verifiedAt: string | null;
  /** "Aug 2026", from `istMonth(verified_at)`. */
  verifiedMonth: string;
  state?: FactsState;
  onOrdering: () => void;
  onHowItWorks: () => void;
  /** "How verification works" opens the website, so it waits for a connection. */
  offline?: boolean;
}) {
  const rows = checkRows(checks, verifiedAt);
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={FACTS.title}
      tabletPanel
      footer={<Button label={FACTS.close} variant="secondary" onPress={onClose} />}
    >
      {state === 'failed' ? (
        <Text variant="body">{FACTS.failed}</Text>
      ) : (
        <View style={styles.body}>
          <Text variant="body" tone="secondary">
            {FACTS.intro(firstName, verifiedMonth)}
          </Text>
          {state === 'loading' ? (
            <View
              accessibilityLabel="Loading what was checked"
              accessibilityState={{ busy: true }}
              style={styles.rows}
            >
              {[0, 1, 2].map((i) => (
                <View key={i} style={styles.row}>
                  <Bone width={size.iconMd} height={size.iconMd} round />
                  <View style={styles.texts}>
                    <Bone width="55%" height={space[16]} />
                    <Bone width="80%" height={space[12]} />
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.rows}>
              {rows.map((r) => (
                <View
                  key={r.key}
                  style={styles.row}
                  accessible
                  accessibilityLabel={`${r.title}. ${r.meaning} ${r.checked}`}
                >
                  <CheckCircle2
                    size={size.iconMd}
                    strokeWidth={size.iconStroke}
                    absoluteStrokeWidth
                    color={color.verifiedIcon}
                  />
                  <View style={styles.texts}>
                    <Text variant="body" style={styles.title}>
                      {r.title}
                    </Text>
                    <Text variant="small" tone="secondary">
                      {r.meaning}
                    </Text>
                    <Text variant="caption" tone="tertiary">
                      {r.checked}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
          <View style={styles.limit}>
            <Text variant="label">{FACTS.limitEyebrow}</Text>
            <Text variant="small" tone="secondary">
              {FACTS.limitBody}
            </Text>
            <Text variant="small" style={styles.title}>
              {FACTS.limitLine}
            </Text>
          </View>
          <Text variant="small" tone="secondary">
            {FACTS.ordering}
          </Text>
          <View style={styles.links}>
            <Button
              label={FACTS.orderingLink}
              variant="tertiary"
              size="md"
              fullWidth={false}
              onPress={onOrdering}
            />
            <Button
              label={FACTS.howItWorks}
              variant="tertiary"
              size="md"
              fullWidth={false}
              onPress={onHowItWorks}
              disabled={offline}
              reason={offline ? PROFILE.howItWorksOffline : undefined}
            />
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
  rows: { gap: space[16] },
  row: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  texts: { flex: 1, gap: space[4] },
  title: { fontWeight: '500' },
  limit: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.tile,
    backgroundColor: color.bgSubtle,
  },
  links: { alignItems: 'flex-start' },
});
