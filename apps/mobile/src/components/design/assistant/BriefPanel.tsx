import { BRIEF_WEIGHT_KEYS, type AssistantBrief, type SceneObject } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card } from '@/components/Display';
import { Text } from '@/components/Text';
import { color, size, space } from '@/theme';
import { BED_SIZE_LABEL, DS, WEIGHT_LABEL } from '../copy';

/** The brief's wants as short phrases, in a fixed order. */
export function wantsList(brief: AssistantBrief): string[] {
  const w = brief.wants;
  const out: string[] = [];
  if (w.bed_size) out.push(BED_SIZE_LABEL[w.bed_size]);
  if (w.wardrobe) out.push('Wardrobe');
  if (w.desk) out.push('Desk');
  if (w.seating > 0) out.push(w.seating === 1 ? '1 seat' : `${w.seating} seats`);
  if (w.storage) out.push('More storage');
  if (w.tv) out.push('TV');
  if (w.puja_unit) out.push('Puja unit');
  return out;
}

/**
 * "What I heard" (D-TB-82; 03 brief panel): the brief as the engine stores it. Room use, people,
 * what must stay (scene pieces by their labels), wants, and the six weights as dots 0 to 3. The
 * numbers here are the brief's own; the model never writes them in.
 */
export function BriefPanel({
  brief,
  objects,
  onStartOver,
  canStartOver,
}: {
  brief: AssistantBrief;
  objects: readonly SceneObject[];
  onStartOver: () => void;
  canStartOver: boolean;
}) {
  const keep = brief.must_keep.map((id) => objects.find((o) => o.id === id)?.label ?? id);
  const wants = wantsList(brief);
  return (
    <Card testID="brief-panel">
      <Text variant="title3" accessibilityRole="header">
        {DS.heard}
      </Text>
      <Row label={DS.heardUse} value={brief.room_use ? ROOM_LABEL[brief.room_use] : DS.notSaid} />
      <Row label={DS.heardPeople} value={brief.people ? String(brief.people) : DS.notSaid} />
      <Row label={DS.heardKeep} value={keep.length ? keep.join(', ') : DS.nothingYet} />
      <Row label={DS.heardWants} value={wants.length ? wants.join(', ') : DS.nothingYet} />
      <Text variant="label">{DS.heardWeights}</Text>
      <View style={styles.weights}>
        {BRIEF_WEIGHT_KEYS.map((k) => {
          const n = brief.weights[k];
          return (
            <View
              key={k}
              style={styles.weight}
              accessible
              accessibilityRole="text"
              accessibilityLabel={DS.weightA11y(WEIGHT_LABEL[k], n)}
              testID={`brief-weight-${k}`}
            >
              <Text variant="small" style={styles.weightLabel}>
                {WEIGHT_LABEL[k]}
              </Text>
              <View style={styles.dots}>
                {[1, 2, 3].map((d) => (
                  <View
                    key={d}
                    testID={d <= n ? `brief-weight-${k}-on` : undefined}
                    style={[styles.dot, d <= n ? styles.dotOn : null]}
                  />
                ))}
              </View>
            </View>
          );
        })}
      </View>
      {canStartOver ? (
        <Button
          label={DS.startOver}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onStartOver}
          testID="start-over"
        />
      ) : null}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text variant="caption" tone="tertiary">
        {label}
      </Text>
      <Text variant="small">{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: space[2] },
  weights: { gap: space[4] },
  weight: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  weightLabel: { flex: 1 },
  dots: { flexDirection: 'row', gap: space[4] },
  dot: {
    width: size.iconSm / 2,
    height: size.iconSm / 2,
    borderRadius: size.iconSm / 4,
    borderWidth: size.hairline,
    borderColor: color.borderStrong,
  },
  dotOn: { backgroundColor: color.textPrimary, borderColor: color.textPrimary },
});
